// Muse stub launcher: lives at the install root, reads the .muse-active
// pointer, and launches the active version's app or host. Also the target
// of shortcuts and the muse-desktop:// protocol.
package main

import (
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const (
	detachedProcess       = 0x00000008
	createNewProcessGroup = 0x00000200
	createNoWindow        = 0x08000000
)

func installRoot() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

func activeVersion(root string) (string, error) {
	raw, err := os.ReadFile(filepath.Join(root, ".muse-active"))
	if err != nil {
		return "", err
	}
	v := strings.TrimSpace(strings.TrimPrefix(string(raw), "\ufeff"))
	if v == "" {
		return "", fmt.Errorf("empty .muse-active")
	}
	return v, nil
}

func launchDetached(path string, args ...string) error {
	cmd := exec.Command(path, args...)
	cmd.Dir = filepath.Dir(path)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: detachedProcess | createNewProcessGroup}
	return cmd.Start()
}

func hostAlive() bool {
	client := &http.Client{Timeout: 800 * time.Millisecond}
	resp, err := client.Get("http://127.0.0.1:47653/v1/ping")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == 200
}

func main() {
	root := installRoot()
	mode := "app"
	for _, a := range os.Args[1:] {
		if a == "--host" {
			mode = "host"
		}
	}
	ver, err := activeVersion(root)
	if err != nil {
		fmt.Fprintln(os.Stderr, "muse stub:", err)
		os.Exit(1)
	}
	vdir := filepath.Join(root, "versions", ver)
	os.WriteFile(filepath.Join(vdir, ".muse-in-use"), []byte(time.Now().Format(time.RFC3339)), 0644)
	if mode == "host" {
		if hostAlive() {
			return
		}
		host := filepath.Join(vdir, "MuseHost.exe")
		if err := launchDetached(host); err != nil {
			fmt.Fprintln(os.Stderr, "muse stub: host launch:", err)
			os.Exit(1)
		}
		return
	}
	app := filepath.Join(vdir, "app", "Muse.exe")
	if err := launchDetached(app); err != nil {
		fmt.Fprintln(os.Stderr, "muse stub: app launch:", err)
		os.Exit(1)
	}
}
