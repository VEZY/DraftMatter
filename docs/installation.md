# Install DraftMatter

## On a phone

Open [app.draftmatter.eu](https://app.draftmatter.eu) in your browser. Tap **Install DraftMatter** on the home page or choose **More → Install DraftMatter** in a manuscript.

- **iPhone** — In Safari, tap **Share** (sometimes under **…**), then **Add to Home Screen**. Turn on **Open as Web App** if available and tap **Add**.
- **Android** — Confirm the browser's installation prompt. If you see instructions instead, open the browser menu and choose **Install app** or **Add to Home screen**. Some browsers offer a shortcut that opens in a tab.

Open the icon and sign in with the same account to find your online papers. You still need a connection for collaboration. A draft saved only in a browser tab stays in that browser.

### Review a manuscript

Papers open in reading mode. Tap a highlighted passage to see its discussion or tap **Review** to browse the threads and suggestions.

To leave a comment, touch and hold a word, drag the selection handles, then tap **Add comment**. Check the quoted passage, write your message and tap **Add comment** again. To revise your own message, open the discussion, tap **Edit**, then **Save**.

If you can edit the paper, tap **Edit** at the top. Tapping the text now places the cursor. When the cursor is in a commented passage, **Open comment** appears at the bottom. Tap **Done** to return to reading.

## On a computer

Open [Download DraftMatter](https://www.draftmatter.eu/#download) and choose your operating system and processor. The files are hosted on [GitHub Releases](https://github.com/VEZY/DraftMatter/releases). You can also reach the download page from **Download desktop app** on the web app home.

These downloads do not carry a verified publisher signature. macOS uses a free ad hoc signature and is not notarized; Windows installers are unsigned. First-launch warnings are expected, and managed computers may block installation. The steps below approve only the chosen download; do not disable system-wide security controls.

## Check the download

Download **SHA256SUMS-desktop** from the same combined release as the installer. A desktop-only release uses **SHA256SUMS**. Replace the example filenames below with the exact downloaded filename and compare the result with the matching entry in that file.

```sh
# macOS
shasum -a 256 DraftMatter_VERSION_darwin_aarch64_dmg.dmg

# Linux
sha256sum DraftMatter_VERSION_linux_amd64_appimage.AppImage
```

```powershell
# Windows PowerShell
Get-FileHash .\DraftMatter_VERSION_windows_x64_nsis.exe -Algorithm SHA256
```

The hash must match completely (letter case does not matter). If it differs, stop and download again. Checksums detect damaged or changed downloads; a checksum on the same release is not independent proof of publisher identity.

## macOS

1. In **Apple menu → About This Mac**, check whether your Mac has an Apple chip or an Intel processor. Choose the `darwin_aarch64` DMG for Apple Silicon or `darwin_x64` DMG for Intel.
2. Open the `.dmg` and drag **DraftMatter.app** into **Applications**. Eject the disk image and open DraftMatter from Applications.
3. If macOS says the developer cannot be verified or Apple cannot check the app, dismiss the alert. After checking the source and checksum, open **System Settings → Privacy & Security**, find the blocked DraftMatter launch, choose **Open Anyway**, and confirm **Open**. You may need to authenticate. This approval is available shortly after the blocked launch.
4. Later launches should work from Applications normally.

An ad hoc signature checks bundle integrity locally; it does not establish an Apple-verified publisher. If macOS reports malware or says the app is damaged, stop and report the exact message rather than removing quarantine attributes or disabling Gatekeeper. On a managed Mac, ask your administrator if the approval is unavailable.

See [Apple's instructions for opening downloaded apps](https://support.apple.com/en-us/102445).

## Windows

1. Under **Settings → System → About**, check **System type**. Choose the x64 setup executable for an Intel or AMD PC, or the ARM64 setup executable for an ARM-based PC. An MSI package is also available for x64 installations managed by an administrator.
2. Check the checksum and run the installer. If Microsoft Defender SmartScreen displays **Windows protected your PC**, choose **More info → Run anyway** only if you trust this download. An **Unknown publisher** prompt is expected for an unsigned installer.
3. Finish setup and launch DraftMatter from the Start menu. The NSIS installer also adds the application directory to your user `PATH`; open a new terminal before using `draftmatter`.

The **Run anyway** option is not available under every policy. Smart App Control, Windows in S mode, or an organization's rules may block unsigned software. Do not turn those protections off to install DraftMatter; use an approved device or ask your administrator. If antivirus reports malware, stop and report the message.

See Microsoft’s [SmartScreen guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/publish-first-app) and [Smart App Control FAQ](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions).

## Linux

Run `uname -m` if you are unsure of the architecture. Choose **x64** (`linux_amd64`) for `x86_64` or **ARM64** (`linux_arm64`) for `aarch64`.

For Debian/Ubuntu, download the `.deb` and install it using your package manager so dependencies can be resolved. From the download directory, substitute the actual filename:

```sh
sudo apt install ./DraftMatter_VERSION_linux_amd64_deb.deb
```

Then launch DraftMatter from your application menu or run `draftmatter`.

For other distributions, try the `.AppImage`. Make the downloaded file executable and run it as your normal user:

```sh
chmod +x ./DraftMatter_VERSION_linux_amd64_appimage.AppImage
./DraftMatter_VERSION_linux_amd64_appimage.AppImage
```

AppImage compatibility depends on your distribution and system libraries. If it reports a missing FUSE library, follow the [AppImage FUSE troubleshooting guide](https://docs.appimage.org/user-guide/troubleshooting/fuse.html) for your distribution. Do not run the AppImage with `sudo`. See [Running AppImages](https://docs.appimage.org/user-guide/run-appimages.html).

## After installation

DraftMatter bundles its assistant sidecars. Python, R, Julia and their Jupyter kernels, Git, and optional export tools are discovered separately when needed; installing the desktop app does not install those environments. Opening a manuscript does not run its code.

To update, download a newer published release, verify its checksum and install it using the same platform steps. Keep manuscript projects and backups separate from the application installation directory.
