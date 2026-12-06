// MuseSetup: per-user installer for Muse Desktop (Windows).
// Embeds payload.zip with layout:
//   Muse.exe            (stub, -> install root)
//   versions/<ver>/...  (app/ + MuseHost.exe)
// Installs to %LOCALAPPDATA%\Programs\Muse, writes version pointers,
// shortcuts, the muse-desktop:// protocol, an uninstall registry entry,
// and a logon scheduled task that starts the platform host.
// Run the copied Uninstall.exe (or pass --uninstall) to remove.
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

//go:embed payload.zip
var payload []byte

const version = "0.2.0"

func installDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, "AppData", "Local")
	}
	return filepath.Join(base, "Programs", "Muse")
}

func run(name string, args ...string) {
	cmd := exec.Command(name, args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		fmt.Printf("  [warn] %s %s: %v\n%s\n", name, strings.Join(args, " "), err, out)
	}
}

func extractAll(dir string) error {
	r, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return err
	}
	for _, f := range r.File {
		target := filepath.Join(dir, filepath.Clean("/"+f.Name))
		if !strings.HasPrefix(target, dir) {
			return fmt.Errorf("bad entry %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			os.MkdirAll(target, 0755)
			continue
		}
		os.MkdirAll(filepath.Dir(target), 0755)
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(target)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, rc)
		out.Close()
		rc.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func makeShortcut(linkPath, target, workdir string) {
	script := fmt.Sprintf(
		"$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%s');$s.TargetPath='%s';$s.WorkingDirectory='%s';$s.Save()",
		strings.ReplaceAll(linkPath, "'", "''"), strings.ReplaceAll(target, "'", "''"), strings.ReplaceAll(workdir, "'", "''"))
	run("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
}

func doInstall() int {
	dir := installDir()
	fmt.Println("Installing Muse Desktop", version, "to", dir)
	if err := os.MkdirAll(dir, 0755); err != nil {
		fmt.Println("mkdir:", err)
		return 1
	}
	if err := extractAll(dir); err != nil {
		fmt.Println("extract:", err)
		return 1
	}
	os.WriteFile(filepath.Join(dir, ".muse-active"), []byte(version), 0644)
	os.WriteFile(filepath.Join(dir, ".muse-latest"), []byte(version), 0644)
	// uninstaller = a copy of this binary
	self, _ := os.Executable()
	if data, err := os.ReadFile(self); err == nil {
		os.WriteFile(filepath.Join(dir, "Uninstall.exe"), data, 0755)
	}
	stub := filepath.Join(dir, "Muse.exe")
	// shortcuts
	desktop := filepath.Join(os.Getenv("USERPROFILE"), "Desktop", "Muse.lnk")
	makeShortcut(desktop, stub, dir)
	startMenu := filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Muse.lnk")
	os.MkdirAll(filepath.Dir(startMenu), 0755)
	makeShortcut(startMenu, stub, dir)
	// deep link protocol (per-user)
	proto := `Software\Classes\muse-desktop`
	run("reg", "add", `HKCU\`+proto, "/ve", "/d", "URL:Muse Desktop", "/f")
	run("reg", "add", `HKCU\`+proto, "/v", "URL Protocol", "/d", "", "/f")
	run("reg", "add", `HKCU\`+proto+`\shell\open\command`, "/ve", "/d", `"`+stub+`" "%1"`, "/f")
	// uninstall entry
	un := `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MuseDesktop`
	run("reg", "add", un, "/v", "DisplayName", "/d", "Muse", "/f")
	run("reg", "add", un, "/v", "DisplayVersion", "/d", version, "/f")
	run("reg", "add", un, "/v", "InstallLocation", "/d", dir, "/f")
	run("reg", "add", un, "/v", "UninstallString", "/d", filepath.Join(dir, "Uninstall.exe"), "/f")
	run("reg", "add", un, "/v", "Publisher", "/d", "Muse (personal build)", "/f")
	// logon task for the host
	run("schtasks", "/create", "/tn", "MuseHost", "/tr", `"`+stub+`" --host`, "/sc", "onlogon", "/rl", "limited", "/f")
	// start host + app now
	run(stub, "--host")
	run(stub)
	fmt.Println("INSTALL DONE")
	return 0
}

func doUninstall() int {
	dir := installDir()
	fmt.Println("Uninstalling Muse Desktop from", dir)
	run("schtasks", "/delete", "/tn", "MuseHost", "/f")
	run("taskkill", "/im", "MuseHost.exe", "/f")
	run("taskkill", "/im", "Muse.exe", "/f")
	run("reg", "delete", `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MuseDesktop`, "/f")
	run("reg", "delete", `HKCU\Software\Classes\muse-desktop`, "/f")
	os.Remove(filepath.Join(os.Getenv("USERPROFILE"), "Desktop", "Muse.lnk"))
	os.Remove(filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Muse.lnk"))
	// schedule own directory removal after exit
	script := fmt.Sprintf("Start-Sleep 2; Remove-Item -Recurse -Force '%s'", dir)
	cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Start()
	fmt.Println("UNINSTALL DONE")
	return 0
}

func main() {
	self, _ := os.Executable()
	uninstall := strings.Contains(strings.ToLower(filepath.Base(self)), "uninstall")
	for _, a := range os.Args[1:] {
		if a == "--uninstall" {
			uninstall = true
		}
	}
	if uninstall {
		os.Exit(doUninstall())
	}
	os.Exit(doInstall())
}
