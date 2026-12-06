package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func setupTestServer(t *testing.T) (*State, http.Handler, string, string) {
	t.Helper()
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	rootDir := filepath.Join(tmp, "workspace")
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(rootDir, 0755); err != nil {
		t.Fatal(err)
	}

	doc := AuthzDoc{
		Version:  2,
		Revision: 1,
		Authorization: AuthzBody{
			ConnectorIDs:  []string{"files_custom"},
			SemanticRoots: []string{},
			CustomRoots:   []CustomRoot{{ID: "testroot", Name: "test", Path: rootDir}},
		},
		KnownConnectorIDs: knownConnectors,
		Committed:         true,
	}
	computeEffective(&doc)
	rawAuthz, _ := json.MarshalIndent(doc, "", "  ")
	authzPath := filepath.Join(dataDir, "authz.json")
	if err := os.WriteFile(authzPath, rawAuthz, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "token.head"), []byte("a"), 0600); err != nil {
		t.Fatal(err)
	}
	tok := "test-token-123456"
	if err := os.WriteFile(filepath.Join(dataDir, "token.slot-a"), []byte(tok), 0600); err != nil {
		t.Fatal(err)
	}

	st := &State{authzPath: authzPath, dataDir: dataDir}
	st.mu.Lock()
	if err := st.loadAuthzLocked(); err != nil {
		t.Fatal(err)
	}
	st.mu.Unlock()
	return st, newServerMUX(st), rootDir, tok
}

func doJSONReq(t *testing.T, h http.Handler, tok, path string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode JSON for %s failed: %v (body=%s)", path, err, rec.Body.String())
	}
	return rec.Code, out
}

func TestChunkedAndLineRangeReadOver2MB(t *testing.T) {
	_, h, rootDir, tok := setupTestServer(t)

	// Build a 2.5 MiB text file (multi-line)
	var sb strings.Builder
	for i := 1; sb.Len() < 2600000; i++ {
		sb.WriteString(fmt.Sprintf("line-%06d: muse chunked bridge verification payload data!\n", i))
	}
	content := sb.String()
	expectedSum := sha256.Sum256([]byte(content))
	expectedHex := hex.EncodeToString(expectedSum[:])

	if err := os.WriteFile(filepath.Join(rootDir, "big.txt"), []byte(content), 0644); err != nil {
		t.Fatal(err)
	}

	// 1. Full read must return 413 LIMIT_EXCEEDED
	code, resp := doJSONReq(t, h, tok, "/v1/read?root=testroot&path=big.txt")
	if code != 413 || resp["code"] != "LIMIT_EXCEEDED" {
		t.Fatalf("expected 413 LIMIT_EXCEEDED, got %d %#v", code, resp)
	}

	// 2. Chunked offset/limit read reconstructs exact bytes and SHA256
	var assembled strings.Builder
	offset := 0
	chunks := 0
	for {
		url := fmt.Sprintf("/v1/read?root=testroot&path=big.txt&offset=%d&limit=%d", offset, 1024*1024)
		c, r := doJSONReq(t, h, tok, url)
		if c != 200 || r["ok"] != true {
			t.Fatalf("chunk read at offset %d failed: %d %#v", offset, c, r)
		}
		assembled.WriteString(r["content"].(string))
		chunks++
		if !r["hasMore"].(bool) {
			break
		}
		offset = int(r["nextOffset"].(float64))
	}
	if chunks < 3 {
		t.Fatalf("expected at least 3 chunks for 2.5MB file, got %d", chunks)
	}
	gotSum := sha256.Sum256([]byte(assembled.String()))
	if hex.EncodeToString(gotSum[:]) != expectedHex {
		t.Fatalf("reconstructed SHA256 mismatch")
	}

	// 3. startLine/endLine read
	code, r := doJSONReq(t, h, tok, "/v1/read?root=testroot&path=big.txt&startLine=10&endLine=12")
	if code != 200 || r["linesReturned"].(float64) != 3 || r["hasMore"] != true {
		t.Fatalf("unexpected line-range response: %d %#v", code, r)
	}
	txt := r["content"].(string)
	if !strings.Contains(txt, "line-000010:") || !strings.Contains(txt, "line-000012:") || strings.Contains(txt, "line-000013:") {
		t.Fatalf("unexpected lines content: %q", txt)
	}
}

func TestSearchGlobAndKeywordAndTruncation(t *testing.T) {
	_, h, rootDir, tok := setupTestServer(t)

	if err := os.MkdirAll(filepath.Join(rootDir, "docs"), 0755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(rootDir, "docs", "alpha.md"), []byte("# Alpha\nMuseBridgeNeedle line 2\nother line\n"), 0644)
	_ = os.WriteFile(filepath.Join(rootDir, "docs", "beta.txt"), []byte("MuseBridgeNeedle txt\n"), 0644)
	_ = os.WriteFile(filepath.Join(rootDir, "gamma.md"), []byte("nothing here\n"), 0644)

	// Glob search
	code, resp := doJSONReq(t, h, tok, "/v1/search?root=testroot&glob=*.md")
	if code != 200 || int(resp["count"].(float64)) != 2 || resp["truncated"] != false {
		t.Fatalf("glob search mismatch: %d %#v", code, resp)
	}

	// Keyword query search
	code, resp = doJSONReq(t, h, tok, "/v1/search?root=testroot&query=musebridgeneedle")
	if code != 200 || int(resp["count"].(float64)) != 2 {
		t.Fatalf("keyword search mismatch: %d %#v", code, resp)
	}
	results := resp["results"].([]any)
	first := results[0].(map[string]any)
	if first["line"].(float64) < 1 || !strings.Contains(first["snippet"].(string), "MuseBridgeNeedle") {
		t.Fatalf("unexpected search snippet: %#v", first)
	}

	// Truncation limit=1
	code, resp = doJSONReq(t, h, tok, "/v1/search?root=testroot&query=musebridgeneedle&limit=1")
	if code != 200 || int(resp["count"].(float64)) != 1 || resp["truncated"] != true {
		t.Fatalf("expected truncated=true for limit=1: %d %#v", code, resp)
	}
}

func TestDenylistAcrossReadSearchListAndCustomAuthzOverride(t *testing.T) {
	st, h, rootDir, tok := setupTestServer(t)

	_ = os.WriteFile(filepath.Join(rootDir, ".env"), []byte("SECRET=123\n"), 0644)
	_ = os.WriteFile(filepath.Join(rootDir, "private.key"), []byte("SECRET_KEY_DATA\n"), 0644)
	_ = os.WriteFile(filepath.Join(rootDir, "server.pem"), []byte("SECRET_PEM_DATA\n"), 0644)
	_ = os.WriteFile(filepath.Join(rootDir, "id_rsa"), []byte("SSH_PRIVATE\n"), 0644)
	_ = os.WriteFile(filepath.Join(rootDir, "safe.txt"), []byte("SECRET_OK\n"), 0644)
	_ = os.MkdirAll(filepath.Join(rootDir, ".ssh"), 0755)
	_ = os.WriteFile(filepath.Join(rootDir, ".ssh", "config"), []byte("Host SECRET\n"), 0644)
	_ = os.MkdirAll(filepath.Join(rootDir, "node_modules", "pkg"), 0755)
	_ = os.WriteFile(filepath.Join(rootDir, "node_modules", "pkg", "index.js"), []byte("SECRET_JS\n"), 0644)

	for _, blocked := range []string{".env", "private.key", "server.pem", "id_rsa", ".ssh/config", "node_modules/pkg/index.js"} {
		code, resp := doJSONReq(t, h, tok, "/v1/read?root=testroot&path="+blocked)
		if code != 403 || resp["code"] != "DENIED_PATH" {
			t.Fatalf("expected 403 DENIED_PATH for %s, got %d %#v", blocked, code, resp)
		}
	}

	// List must hide denied files and folders
	code, listResp := doJSONReq(t, h, tok, "/v1/list?root=testroot")
	if code != 200 {
		t.Fatalf("list failed: %d", code)
	}
	items := listResp["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["name"] != "safe.txt" {
		t.Fatalf("expected only safe.txt in list, got %#v", items)
	}

	// Search must only return safe.txt
	code, searchResp := doJSONReq(t, h, tok, "/v1/search?root=testroot&query=SECRET")
	if code != 200 || int(searchResp["count"].(float64)) != 1 {
		t.Fatalf("expected 1 search result (safe.txt), got %d %#v", code, searchResp)
	}
	only := searchResp["results"].([]any)[0].(map[string]any)
	if only["path"] != "safe.txt" {
		t.Fatalf("expected safe.txt in search results, got %#v", only)
	}

	// Custom denylist in authz.json can add new pattern (safe.txt) and remove default (*.key)
	raw, _ := os.ReadFile(st.authzPath)
	var doc AuthzDoc
	_ = json.Unmarshal(raw, &doc)
	custom := []string{".env", "safe.txt"}
	doc.Denylist = &custom
	nextRaw, _ := json.MarshalIndent(doc, "", "  ")
	_ = os.WriteFile(st.authzPath, nextRaw, 0600)
	st.mu.Lock()
	_ = st.loadAuthzLocked()
	st.mu.Unlock()

	code, _ = doJSONReq(t, h, tok, "/v1/read?root=testroot&path=private.key")
	if code != 200 {
		t.Fatalf("expected private.key readable after removing *.key from authz denylist, got %d", code)
	}
	code, resp := doJSONReq(t, h, tok, "/v1/read?root=testroot&path=safe.txt")
	if code != 403 || resp["code"] != "DENIED_PATH" {
		t.Fatalf("expected safe.txt blocked after adding to authz denylist, got %d %#v", code, resp)
	}
}

func TestJournalRotationKeepsThreeArchives(t *testing.T) {
	tmp := t.TempDir()
	logPath := filepath.Join(tmp, "invocations.jsonl")

	for round := 1; round <= 5; round++ {
		payload := strings.Repeat(fmt.Sprintf(`{"round":%d}`+"\n", round), 5)
		if err := os.WriteFile(logPath, []byte(payload), 0600); err != nil {
			t.Fatal(err)
		}
		if err := rotateJournalIfNeeded(logPath, 20, 3); err != nil {
			t.Fatalf("rotate round %d failed: %v", round, err)
		}
	}

	for i := 1; i <= 3; i++ {
		if _, err := os.Stat(fmt.Sprintf("%s.%d", logPath, i)); err != nil {
			t.Fatalf("expected archive .%d to exist: %v", i, err)
		}
	}
	if _, err := os.Stat(logPath + ".4"); !os.IsNotExist(err) {
		t.Fatalf("expected .4 not to exist")
	}
}
