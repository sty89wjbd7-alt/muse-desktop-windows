// MuseHost: standalone platform host for Muse Desktop (Windows).
// Serves the read-only file bridge with a Today-style authorization model:
// connectors -> semantic/custom roots -> per-tool exclusions -> effective authz.
// Token stored in A/B slots with a head pointer; every call is journaled.
package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	hostVersion       = "0.3.0"
	port              = "47653"
	maxRead           = 2 << 20 // 2 MiB hard single-response limit
	defaultSearchCap  = 50
	maxSearchCap      = 200
	maxSearchFileSize = 16 << 20 // 16 MiB per file during content search
	journalMaxBytes   = 5 << 20  // 5 MiB rotation threshold
	journalMaxBackups = 3
)

var defaultDenylist = []string{
	".env",
	".env.*",
	"*.pem",
	"*.key",
	"id_rsa*",
	".ssh",
	"node_modules",
}

// ---------- authorization & denylist ----------

type CustomRoot struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Path string `json:"path"`
}

type AuthzBody struct {
	ConnectorIDs    []string     `json:"connectorIds"`
	SemanticRoots   []string     `json:"semanticRoots"`
	CustomRoots     []CustomRoot `json:"customRoots"`
	ExcludedToolIDs []string     `json:"excludedToolIds"`
}

type AuthzDoc struct {
	Version                int       `json:"version"`
	Revision               int       `json:"revision"`
	Paused                 bool      `json:"paused,omitempty"`
	PausedRoots            []string  `json:"pausedRoots,omitempty"`
	Denylist               *[]string `json:"denylist,omitempty"`
	Authorization          AuthzBody `json:"authorization"`
	EffectiveAuthorization AuthzBody `json:"effectiveAuthorization"`
	KnownConnectorIDs      []string  `json:"knownConnectorIds"`
	Committed              bool      `json:"committed"`
}

var knownConnectors = []string{"files_desktop", "files_documents", "files_downloads", "files_other", "files_custom"}

var semanticRootDefs = []struct{ ID, Name, Connector, Sub string }{
	{"sem-desktop", "Desktop", "files_desktop", "Desktop"},
	{"sem-documents", "Documents", "files_documents", "Documents"},
	{"sem-downloads", "Downloads", "files_downloads", "Downloads"},
	{"sem-other", "User folder", "files_other", ""},
}

type Root struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Path string `json:"-"`
}

type State struct {
	mu        sync.RWMutex
	doc       *AuthzDoc
	roots     map[string]*Root
	denylist  []string
	authzPath string
	authzMod  time.Time
	dataDir   string
	journalMu sync.Mutex
}

func dataDir() string {
	base := os.Getenv("APPDATA")
	if base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, "AppData", "Roaming")
	}
	return filepath.Join(base, "muse-desktop")
}

func computeEffective(doc *AuthzDoc) {
	eff := doc.Authorization
	doc.EffectiveAuthorization = eff
}

func resolveDenylist(doc *AuthzDoc) []string {
	if doc != nil && doc.Denylist != nil {
		out := make([]string, 0, len(*doc.Denylist))
		for _, p := range *doc.Denylist {
			t := strings.TrimSpace(p)
			if t != "" {
				out = append(out, t)
			}
		}
		return out
	}
	out := make([]string, len(defaultDenylist))
	copy(out, defaultDenylist)
	return out
}

func matchDenyPattern(relSlash, pattern string) bool {
	pat := strings.ToLower(strings.TrimSpace(filepath.ToSlash(pattern)))
	pat = strings.Trim(pat, "/")
	if pat == "" {
		return false
	}
	cleanRel := strings.ToLower(strings.Trim(path.Clean("/"+filepath.ToSlash(relSlash)), "/"))
	if cleanRel == "" || cleanRel == "." {
		return false
	}
	segs := strings.Split(cleanRel, "/")

	if strings.Contains(pat, "/") {
		if ok, err := path.Match(pat, cleanRel); err == nil && ok {
			return true
		}
		if strings.HasPrefix(cleanRel, pat+"/") || cleanRel == pat {
			return true
		}
		return false
	}

	hasWildcard := strings.ContainsAny(pat, "*?")
	for _, seg := range segs {
		if hasWildcard {
			if ok, err := path.Match(pat, seg); err == nil && ok {
				return true
			}
			continue
		}
		if seg == pat {
			return true
		}
		if pat == ".env" && strings.HasPrefix(seg, ".env.") {
			return true
		}
		// Treat suffix extensions like ".pem" or ".key" as matching both exact name and suffix.
		if strings.HasPrefix(pat, ".") && len(pat) > 1 && pat != ".ssh" && pat != ".env" && strings.HasSuffix(seg, pat) {
			return true
		}
	}
	if hasWildcard {
		if ok, err := path.Match(pat, cleanRel); err == nil && ok {
			return true
		}
	}
	return false
}

func isPathDenied(relSlash string, denylist []string) bool {
	for _, pat := range denylist {
		if matchDenyPattern(relSlash, pat) {
			return true
		}
	}
	return false
}

func (s *State) currentDenylist() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.doc == nil && s.denylist == nil {
		out := make([]string, len(defaultDenylist))
		copy(out, defaultDenylist)
		return out
	}
	out := make([]string, len(s.denylist))
	copy(out, s.denylist)
	return out
}

func (s *State) isDenied(relSlash string) bool {
	return isPathDenied(relSlash, s.currentDenylist())
}

func (s *State) loadAuthzLocked() error {
	raw, err := os.ReadFile(s.authzPath)
	if err != nil {
		return err
	}
	raw = []byte(strings.TrimPrefix(string(raw), "\ufeff"))
	var doc AuthzDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return err
	}
	computeEffective(&doc)
	s.doc = &doc
	s.denylist = resolveDenylist(&doc)
	s.roots = map[string]*Root{}
	home, _ := os.UserHomeDir()
	connSet := map[string]bool{}
	for _, c := range doc.EffectiveAuthorization.ConnectorIDs {
		connSet[c] = true
	}
	semSet := map[string]bool{}
	for _, r := range doc.EffectiveAuthorization.SemanticRoots {
		semSet[r] = true
	}
	for _, def := range semanticRootDefs {
		short := strings.TrimPrefix(def.ID, "sem-")
		if connSet[def.Connector] && semSet[short] {
			p := filepath.Join(home, def.Sub)
			if rp, err := filepath.EvalSymlinks(p); err == nil {
				s.roots[def.ID] = &Root{ID: def.ID, Name: def.Name, Path: rp}
			}
		}
	}
	if connSet["files_custom"] {
		for _, cr := range doc.EffectiveAuthorization.CustomRoots {
			if rp, err := filepath.EvalSymlinks(cr.Path); err == nil {
				s.roots[cr.ID] = &Root{ID: cr.ID, Name: cr.Name, Path: rp}
			}
		}
	}
	if st, err := os.Stat(s.authzPath); err == nil {
		s.authzMod = st.ModTime()
	}
	return nil
}

func (s *State) maybeReload() {
	st, err := os.Stat(s.authzPath)
	if err != nil {
		return
	}
	s.mu.RLock()
	stale := st.ModTime() != s.authzMod
	s.mu.RUnlock()
	if stale {
		s.mu.Lock()
		_ = s.loadAuthzLocked()
		s.mu.Unlock()
	}
}

func (s *State) toolAllowed(tool string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.doc == nil {
		return false
	}
	for _, t := range s.doc.EffectiveAuthorization.ExcludedToolIDs {
		if t == tool {
			return false
		}
	}
	return true
}

// ---------- token A/B slots ----------

func tokenPaths(dir string) (head, a, b string) {
	return filepath.Join(dir, "token.head"), filepath.Join(dir, "token.slot-a"), filepath.Join(dir, "token.slot-b")
}

func readToken(dir string) (string, error) {
	head, a, b := tokenPaths(dir)
	h, err := os.ReadFile(head)
	if err != nil {
		return "", err
	}
	slot := a
	if strings.TrimSpace(string(h)) == "b" {
		slot = b
	}
	tok, err := os.ReadFile(slot)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(tok)), nil
}

func rotateToken(dir string) (string, error) {
	head, a, b := tokenPaths(dir)
	cur := "a"
	if h, err := os.ReadFile(head); err == nil && strings.TrimSpace(string(h)) == "a" {
		cur = "a"
	} else if err == nil {
		cur = "b"
	}
	next, nextPath := "b", b
	if cur == "b" {
		next, nextPath = "a", a
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	tok := hex.EncodeToString(buf)
	if err := os.WriteFile(nextPath, []byte(tok), 0600); err != nil {
		return "", err
	}
	if err := os.WriteFile(head, []byte(next), 0600); err != nil {
		return "", err
	}
	return tok, nil
}

// ---------- journal + rotation ----------

func rotateJournalIfNeeded(logPath string, maxBytes int64, maxBackups int) error {
	if maxBytes <= 0 || maxBackups < 1 {
		return nil
	}
	st, err := os.Stat(logPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	if st.Size() < maxBytes {
		return nil
	}
	oldest := fmt.Sprintf("%s.%d", logPath, maxBackups)
	_ = os.Remove(oldest)
	for i := maxBackups - 1; i >= 1; i-- {
		src := fmt.Sprintf("%s.%d", logPath, i)
		dst := fmt.Sprintf("%s.%d", logPath, i+1)
		if _, err := os.Stat(src); err == nil {
			_ = os.Rename(src, dst)
		}
	}
	return os.Rename(logPath, logPath+".1")
}

func (s *State) journal(tool, root, path string, size int64, sha string, ok bool, errMsg string) {
	s.journalMu.Lock()
	defer s.journalMu.Unlock()
	logPath := filepath.Join(s.dataDir, "invocations.jsonl")
	_ = rotateJournalIfNeeded(logPath, journalMaxBytes, journalMaxBackups)
	rec := map[string]any{
		"ts": time.Now().Format(time.RFC3339), "tool": tool, "root": root,
		"path": path, "size": size, "sha256": sha, "ok": ok, "err": errMsg,
	}
	line, _ := json.Marshal(rec)
	f, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(append(line, '\n'))
}

// ---------- http helpers ----------

type server struct{ st *State }

var errPathDenied = errors.New("path blocked by denylist")
var errSearchTruncated = errors.New("search truncated")

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (sv *server) authed(r *http.Request) bool {
	tok, err := readToken(sv.st.dataDir)
	if err != nil || tok == "" {
		return false
	}
	got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	return subtle.ConstantTimeCompare([]byte(got), []byte(tok)) == 1
}

func (sv *server) resolve(rootID, rel string) (string, *Root, error) {
	sv.st.mu.RLock()
	root := sv.st.roots[rootID]
	sv.st.mu.RUnlock()
	if root == nil {
		return "", nil, fmt.Errorf("unknown root")
	}
	cleanSlash := strings.Trim(path.Clean("/"+filepath.ToSlash(rel)), "/")
	if cleanSlash != "" && cleanSlash != "." && sv.st.isDenied(cleanSlash) {
		return "", root, errPathDenied
	}
	joined := filepath.Join(root.Path, filepath.Clean("/"+rel))
	rp, err := filepath.EvalSymlinks(joined)
	if err != nil {
		return "", root, err
	}
	if rp != root.Path && !strings.HasPrefix(rp, root.Path+string(os.PathSeparator)) {
		return "", root, fmt.Errorf("path escapes root")
	}
	if resolvedRel, relErr := filepath.Rel(root.Path, rp); relErr == nil {
		resolvedSlash := filepath.ToSlash(resolvedRel)
		if resolvedSlash != "" && resolvedSlash != "." && sv.st.isDenied(resolvedSlash) {
			return "", root, errPathDenied
		}
	}
	return rp, root, nil
}

func writeResolveErr(w http.ResponseWriter, err error) {
	if errors.Is(err, errPathDenied) {
		writeJSON(w, 403, map[string]any{"ok": false, "code": "DENIED_PATH", "error": err.Error()})
		return
	}
	writeJSON(w, 404, map[string]any{"ok": false, "error": err.Error()})
}

func (sv *server) handlePing(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{"ok": true, "app": "muse-host", "version": hostVersion})
}

func (sv *server) handleRoots(w http.ResponseWriter, r *http.Request) {
	if !sv.authed(r) {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	sv.st.mu.RLock()
	list := make([]*Root, 0, len(sv.st.roots))
	for _, rt := range sv.st.roots {
		list = append(list, rt)
	}
	sv.st.mu.RUnlock()
	sort.Slice(list, func(i, j int) bool { return list[i].ID < list[j].ID })
	writeJSON(w, 200, map[string]any{"ok": true, "roots": list})
}

func (sv *server) handleList(w http.ResponseWriter, r *http.Request) {
	if !sv.authed(r) {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	if !sv.st.toolAllowed("file.list") {
		writeJSON(w, 403, map[string]any{"ok": false, "error": "tool excluded"})
		return
	}
	rootID, rel := r.URL.Query().Get("root"), r.URL.Query().Get("path")
	full, root, err := sv.resolve(rootID, rel)
	if err != nil {
		sv.st.journal("file.list", rootID, rel, 0, "", false, err.Error())
		writeResolveErr(w, err)
		return
	}
	ents, err := os.ReadDir(full)
	if err != nil {
		writeJSON(w, 404, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	denylist := sv.st.currentDenylist()
	baseRel := ""
	if relToRoot, relErr := filepath.Rel(root.Path, full); relErr == nil && relToRoot != "." {
		baseRel = filepath.ToSlash(relToRoot)
	}
	items := []map[string]any{}
	for _, e := range ents {
		childRel := e.Name()
		if baseRel != "" {
			childRel = baseRel + "/" + e.Name()
		}
		if isPathDenied(childRel, denylist) {
			continue
		}
		info, _ := e.Info()
		var size int64
		if info != nil {
			size = info.Size()
		}
		items = append(items, map[string]any{"name": e.Name(), "dir": e.IsDir(), "size": size})
	}
	sv.st.journal("file.list", rootID, rel, 0, "", true, "")
	writeJSON(w, 200, map[string]any{"ok": true, "items": items})
}

func parseOptionalInt64(q string) (int64, bool, error) {
	if strings.TrimSpace(q) == "" {
		return 0, false, nil
	}
	v, err := strconv.ParseInt(strings.TrimSpace(q), 10, 64)
	return v, true, err
}

func (sv *server) handleRead(w http.ResponseWriter, r *http.Request) {
	if !sv.authed(r) {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	if !sv.st.toolAllowed("file.read") {
		writeJSON(w, 403, map[string]any{"ok": false, "error": "tool excluded"})
		return
	}
	q := r.URL.Query()
	rootID, rel := q.Get("root"), q.Get("path")

	offsetVal, hasOffset, errOff := parseOptionalInt64(q.Get("offset"))
	limitVal, hasLimit, errLim := parseOptionalInt64(q.Get("limit"))
	startLineVal, hasStartLine, errSL := parseOptionalInt64(q.Get("startLine"))
	endLineVal, hasEndLine, errEL := parseOptionalInt64(q.Get("endLine"))

	if errOff != nil || errLim != nil || errSL != nil || errEL != nil {
		writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_RANGE", "error": "invalid numeric range parameter"})
		return
	}
	hasByteRange := hasOffset || hasLimit
	hasLineRange := hasStartLine || hasEndLine
	if hasByteRange && hasLineRange {
		writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_RANGE", "error": "cannot combine offset/limit with startLine/endLine"})
		return
	}

	full, _, err := sv.resolve(rootID, rel)
	if err != nil {
		sv.st.journal("file.read", rootID, rel, 0, "", false, err.Error())
		writeResolveErr(w, err)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		writeJSON(w, 404, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil {
		writeJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if info.IsDir() {
		writeJSON(w, 400, map[string]any{"ok": false, "code": "IS_DIR", "error": "path is a directory"})
		return
	}
	totalSize := info.Size()

	// 1. Byte-range mode: offset / limit
	if hasByteRange {
		offset := int64(0)
		if hasOffset {
			offset = offsetVal
		}
		if offset < 0 {
			writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_RANGE", "error": "offset must be >= 0"})
			return
		}
		if hasLimit && limitVal <= 0 {
			writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_RANGE", "error": "limit must be > 0"})
			return
		}
		if hasLimit && limitVal > maxRead {
			sv.st.journal("file.read", rootID, rel, limitVal, "", false, "limit exceeded")
			writeJSON(w, 413, map[string]any{
				"ok":        false,
				"code":      "LIMIT_EXCEEDED",
				"error":     "requested limit exceeds 2MiB single-response cap",
				"maxBytes":  maxRead,
				"totalSize": totalSize,
			})
			return
		}
		remaining := totalSize - offset
		if remaining < 0 {
			remaining = 0
		}
		if !hasLimit && remaining > maxRead {
			sv.st.journal("file.read", rootID, rel, remaining, "", false, "limit exceeded")
			writeJSON(w, 413, map[string]any{
				"ok":        false,
				"code":      "LIMIT_EXCEEDED",
				"error":     "remaining bytes exceed 2MiB single-response cap; pass limit <= 2097152",
				"maxBytes":  maxRead,
				"totalSize": totalSize,
			})
			return
		}
		effectiveLimit := int64(maxRead)
		if hasLimit {
			effectiveLimit = limitVal
		}
		if offset > 0 {
			if _, err := f.Seek(offset, io.SeekStart); err != nil {
				writeJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
				return
			}
		}
		data, err := io.ReadAll(io.LimitReader(f, effectiveLimit))
		if err != nil {
			writeJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		sum := sha256.Sum256(data)
		sha := hex.EncodeToString(sum[:])
		nextOffset := offset + int64(len(data))
		if nextOffset > totalSize {
			nextOffset = totalSize
		}
		hasMore := nextOffset < totalSize
		sv.st.journal("file.read", rootID, rel, int64(len(data)), sha, true, "")
		resp := map[string]any{
			"ok":         true,
			"size":       len(data),
			"offset":     offset,
			"limit":      effectiveLimit,
			"totalSize":  totalSize,
			"nextOffset": nextOffset,
			"hasMore":    hasMore,
			"sha256":     sha,
		}
		if isText(data) {
			resp["encoding"] = "utf8"
			resp["content"] = string(data)
		} else {
			resp["encoding"] = "base64"
			resp["content"] = base64.StdEncoding.EncodeToString(data)
		}
		writeJSON(w, 200, resp)
		return
	}

	// 2. Line-range mode: startLine / endLine (1-based inclusive)
	if hasLineRange {
		startLine := int64(1)
		if hasStartLine {
			startLine = startLineVal
		}
		endLine := int64(0)
		if hasEndLine {
			endLine = endLineVal
		}
		if startLine < 1 || (hasEndLine && endLine < startLine) {
			writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_RANGE", "error": "invalid startLine/endLine"})
			return
		}

		br := bufio.NewReaderSize(f, 64*1024)
		var out bytes.Buffer
		var lineNo int64
		var linesReturned int64
		hasMore := false

		for {
			chunk, readErr := br.ReadBytes('\n')
			if len(chunk) > 0 {
				lineNo++
				if lineNo >= startLine && (!hasEndLine || lineNo <= endLine) {
					if out.Len()+len(chunk) > maxRead {
						sv.st.journal("file.read", rootID, rel, int64(out.Len()+len(chunk)), "", false, "limit exceeded")
						writeJSON(w, 413, map[string]any{
							"ok":        false,
							"code":      "LIMIT_EXCEEDED",
							"error":     "selected line range exceeds 2MiB single-response cap",
							"maxBytes":  maxRead,
							"totalSize": totalSize,
						})
						return
					}
					out.Write(chunk)
					linesReturned++
				} else if hasEndLine && lineNo > endLine {
					hasMore = true
					break
				}
			}
			if readErr == io.EOF {
				break
			}
			if readErr != nil {
				writeJSON(w, 500, map[string]any{"ok": false, "error": readErr.Error()})
				return
			}
		}

		data := out.Bytes()
		sum := sha256.Sum256(data)
		sha := hex.EncodeToString(sum[:])
		actualEnd := startLine - 1
		if linesReturned > 0 {
			actualEnd = startLine + linesReturned - 1
		}
		sv.st.journal("file.read", rootID, rel, int64(len(data)), sha, true, "")
		resp := map[string]any{
			"ok":            true,
			"size":          len(data),
			"startLine":     startLine,
			"endLine":       actualEnd,
			"linesReturned": linesReturned,
			"hasMore":       hasMore,
			"totalSize":     totalSize,
			"sha256":        sha,
		}
		if isText(data) {
			resp["encoding"] = "utf8"
			resp["content"] = string(data)
		} else {
			resp["encoding"] = "base64"
			resp["content"] = base64.StdEncoding.EncodeToString(data)
		}
		writeJSON(w, 200, resp)
		return
	}

	// 3. Legacy full-file read (still hard-capped at 2 MiB)
	data, err := io.ReadAll(io.LimitReader(f, maxRead+1))
	if err != nil {
		writeJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if len(data) > maxRead {
		sv.st.journal("file.read", rootID, rel, totalSize, "", false, "too large")
		writeJSON(w, 413, map[string]any{
			"ok":        false,
			"code":      "LIMIT_EXCEEDED",
			"error":     "file exceeds 2MiB read limit; use offset/limit or startLine/endLine",
			"maxBytes":  maxRead,
			"totalSize": totalSize,
		})
		return
	}
	sum := sha256.Sum256(data)
	sha := hex.EncodeToString(sum[:])
	sv.st.journal("file.read", rootID, rel, int64(len(data)), sha, true, "")
	if isText(data) {
		writeJSON(w, 200, map[string]any{"ok": true, "encoding": "utf8", "content": string(data), "size": len(data), "totalSize": totalSize, "sha256": sha})
	} else {
		writeJSON(w, 200, map[string]any{"ok": true, "encoding": "base64", "content": base64.StdEncoding.EncodeToString(data), "size": len(data), "totalSize": totalSize, "sha256": sha})
	}
}

type searchResult struct {
	Root    string `json:"root"`
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Snippet string `json:"snippet"`
}

func matchGlobPattern(name, relSlash, globPat string) bool {
	if globPat == "" {
		return true
	}
	lPat := strings.ToLower(strings.TrimSpace(filepath.ToSlash(globPat)))
	if strings.Contains(lPat, "/") {
		ok, err := path.Match(lPat, strings.ToLower(relSlash))
		return err == nil && ok
	}
	ok, err := path.Match(lPat, strings.ToLower(name))
	return err == nil && ok
}

func trimSnippet(line string, maxRunes int) string {
	s := strings.TrimRight(line, "\r\n")
	runes := []rune(s)
	if len(runes) > maxRunes {
		return string(runes[:maxRunes]) + "..."
	}
	return s
}

func (sv *server) handleSearch(w http.ResponseWriter, r *http.Request) {
	if !sv.authed(r) {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	if !sv.st.toolAllowed("file.search") {
		writeJSON(w, 403, map[string]any{"ok": false, "error": "tool excluded"})
		return
	}
	q := r.URL.Query()
	rootID := strings.TrimSpace(q.Get("root"))
	relStart := strings.TrimSpace(q.Get("path"))
	globPat := strings.TrimSpace(q.Get("glob"))
	textQuery := q.Get("query")
	if textQuery == "" {
		textQuery = q.Get("q")
	}
	textQuery = strings.TrimSpace(textQuery)
	if globPat == "" && textQuery == "" {
		writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_QUERY", "error": "glob or query is required"})
		return
	}

	limit := defaultSearchCap
	if limRaw := strings.TrimSpace(q.Get("limit")); limRaw != "" {
		v, err := strconv.Atoi(limRaw)
		if err != nil || v < 1 {
			writeJSON(w, 400, map[string]any{"ok": false, "code": "INVALID_QUERY", "error": "limit must be >= 1"})
			return
		}
		if v > maxSearchCap {
			v = maxSearchCap
		}
		limit = v
	}

	type searchTarget struct {
		root *Root
		dir  string
	}
	targets := []searchTarget{}
	if rootID != "" {
		full, root, err := sv.resolve(rootID, relStart)
		if err != nil {
			sv.st.journal("file.search", rootID, relStart, 0, "", false, err.Error())
			writeResolveErr(w, err)
			return
		}
		targets = append(targets, searchTarget{root: root, dir: full})
	} else {
		sv.st.mu.RLock()
		roots := make([]*Root, 0, len(sv.st.roots))
		for _, rt := range sv.st.roots {
			roots = append(roots, rt)
		}
		sv.st.mu.RUnlock()
		sort.Slice(roots, func(i, j int) bool { return roots[i].ID < roots[j].ID })
		for _, rt := range roots {
			targets = append(targets, searchTarget{root: rt, dir: rt.Path})
		}
	}

	denylist := sv.st.currentDenylist()
	lowerQuery := strings.ToLower(textQuery)
	results := []searchResult{}
	truncated := false

	for _, t := range targets {
		if truncated {
			break
		}
		err := filepath.WalkDir(t.dir, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return nil
			}
			relFromRoot, relErr := filepath.Rel(t.root.Path, p)
			if relErr != nil {
				return nil
			}
			relSlash := filepath.ToSlash(relFromRoot)
			if relSlash != "." && isPathDenied(relSlash, denylist) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.Type()&os.ModeSymlink != 0 {
				rp, symErr := filepath.EvalSymlinks(p)
				if symErr != nil {
					return nil
				}
				if rp != t.root.Path && !strings.HasPrefix(rp, t.root.Path+string(os.PathSeparator)) {
					return nil
				}
				if symRel, sErr := filepath.Rel(t.root.Path, rp); sErr == nil {
					symSlash := filepath.ToSlash(symRel)
					if symSlash != "." && isPathDenied(symSlash, denylist) {
						return nil
					}
				}
			}
			if d.IsDir() {
				return nil
			}
			if globPat != "" && !matchGlobPattern(d.Name(), relSlash, globPat) {
				return nil
			}
			if lowerQuery == "" {
				if len(results) >= limit {
					truncated = true
					return errSearchTruncated
				}
				results = append(results, searchResult{Root: t.root.ID, Path: relSlash, Line: 0, Snippet: ""})
				return nil
			}
			info, infoErr := d.Info()
			if infoErr != nil || info.Size() > maxSearchFileSize {
				return nil
			}
			f, openErr := os.Open(p)
			if openErr != nil {
				return nil
			}
			defer f.Close()
			headBuf := make([]byte, 4096)
			hn, _ := f.Read(headBuf)
			if !isText(headBuf[:hn]) {
				return nil
			}
			if _, seekErr := f.Seek(0, io.SeekStart); seekErr != nil {
				return nil
			}
			br := bufio.NewReaderSize(f, 32*1024)
			lineNo := 0
			for {
				lineStr, rErr := br.ReadString('\n')
				if len(lineStr) > 0 {
					lineNo++
					if strings.Contains(strings.ToLower(lineStr), lowerQuery) {
						if len(results) >= limit {
							truncated = true
							return errSearchTruncated
						}
						results = append(results, searchResult{
							Root:    t.root.ID,
							Path:    relSlash,
							Line:    lineNo,
							Snippet: trimSnippet(lineStr, 240),
						})
					}
				}
				if rErr != nil {
					break
				}
			}
			return nil
		})
		if errors.Is(err, errSearchTruncated) {
			break
		}
	}

	sv.st.journal("file.search", rootID, relStart, int64(len(results)), "", true, "")
	writeJSON(w, 200, map[string]any{
		"ok":        true,
		"results":   results,
		"count":     len(results),
		"limit":     limit,
		"truncated": truncated,
	})
}

func (sv *server) handleStat(w http.ResponseWriter, r *http.Request) {
	if !sv.authed(r) {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	if !sv.st.toolAllowed("file.stat") {
		writeJSON(w, 403, map[string]any{"ok": false, "error": "tool excluded"})
		return
	}
	rootID, rel := r.URL.Query().Get("root"), r.URL.Query().Get("path")
	full, _, err := sv.resolve(rootID, rel)
	if err != nil {
		writeResolveErr(w, err)
		return
	}
	info, err := os.Stat(full)
	if err != nil {
		writeJSON(w, 404, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "dir": info.IsDir(), "size": info.Size(), "mtime": info.ModTime().Format(time.RFC3339)})
}

func (sv *server) handleAuthz(w http.ResponseWriter, r *http.Request) {
	if !sv.authed(r) {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	sv.st.mu.RLock()
	doc := sv.st.doc
	sv.st.mu.RUnlock()
	writeJSON(w, 200, map[string]any{"ok": true, "authz": doc, "denylist": sv.st.currentDenylist()})
}

func (sv *server) handleRotate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, 405, map[string]any{"ok": false, "error": "method"})
		return
	}
	// rotation requires the current token, or localhost origin for install-time seeding
	remote := r.RemoteAddr
	isLocal := strings.HasPrefix(remote, "127.0.0.1:") || strings.HasPrefix(remote, "[::1]:")
	if !sv.authed(r) && !isLocal {
		writeJSON(w, 401, map[string]any{"ok": false, "error": "unauthorized"})
		return
	}
	tok, err := rotateToken(sv.st.dataDir)
	if err != nil {
		writeJSON(w, 500, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	sv.st.journal("token.rotate", "", "", 0, "", true, "")
	writeJSON(w, 200, map[string]any{"ok": true, "token": tok})
}

func isText(b []byte) bool {
	for _, c := range b {
		if c == 0 {
			return false
		}
	}
	return true
}

func newServerMUX(st *State) http.Handler {
	sv := &server{st: st}
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/ping", sv.handlePing)
	mux.HandleFunc("/v1/roots", sv.handleRoots)
	mux.HandleFunc("/v1/list", sv.handleList)
	mux.HandleFunc("/v1/read", sv.handleRead)
	mux.HandleFunc("/v1/search", sv.handleSearch)
	mux.HandleFunc("/v1/stat", sv.handleStat)
	mux.HandleFunc("/v2/authz", sv.handleAuthz)
	mux.HandleFunc("/v2/token/rotate", sv.handleRotate)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		st.maybeReload()
		mux.ServeHTTP(w, r)
	})
}

func main() {
	dir := dataDir()
	_ = os.MkdirAll(dir, 0755)
	st := &State{authzPath: filepath.Join(dir, "authz.json"), dataDir: dir}
	st.mu.Lock()
	if err := st.loadAuthzLocked(); err != nil {
		fmt.Fprintf(os.Stderr, "authz load: %v (starting with no roots)\n", err)
		st.doc = &AuthzDoc{Version: 2, KnownConnectorIDs: knownConnectors}
		st.roots = map[string]*Root{}
		st.denylist = resolveDenylist(st.doc)
	}
	st.mu.Unlock()
	if _, err := readToken(dir); err != nil {
		if _, err := rotateToken(dir); err != nil {
			fmt.Fprintf(os.Stderr, "token seed: %v\n", err)
		}
	}
	handler := newServerMUX(st)
	fmt.Printf("muse-host %s listening on :%s (data %s)\n", hostVersion, port, dir)
	srv := &http.Server{Addr: ":" + port, Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	if err := srv.ListenAndServe(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
