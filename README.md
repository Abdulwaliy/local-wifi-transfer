# Local Wi-Fi File Transfer Tool (`Wi-Fi Drop`)

A fast, zero-dependency **local Wi-Fi file transfer** and **live text/link sharing** tool built with Node.js. Share files and folders between Windows, macOS, Linux, iPhone, and Android using any web browser—no app installation required on the receiving device.

## Features

- **Zero External Dependencies**: Runs on pure Node.js (`>=20`) built-in modules. No `npm install` needed.
- **QR Code Pairing & mDNS (`wifidrop.local`)**:
  - Automatically detects your active Wi-Fi/LAN IPv4 address and prints a scannable ASCII QR code in the terminal plus an SVG QR code in the web UI.
  - Responds to `wifidrop.local` over mDNS/Bonjour so Macs and iPhones can connect by hostname.
  - **Live IP-Change Detection**: Watches for Wi-Fi/Hotspot switches and automatically updates the terminal log and browser QR modal via SSE without restarting.
- **Fast Streaming Transfers & Batch ZIP**:
  - 1 MB stream buffers (`highWaterMark`) and `TCP_NODELAY` for high-speed LAN transfers.
  - Supports folder drag-and-drop, subfolder browsing, and **Download All / Selected as ZIP** streamed on the fly.
  - Supports HTTP `Range` requests (`206 Partial Content`) for resumable downloads and media seeking.
- **Media Thumbnails, Lightbox & Chime**:
  - Shows image thumbnails in the file list and opens an in-page **Lightbox** for images, video, audio, and PDFs.
  - Optional Web Audio upload chime when another device sends you a file.
- **Live Quick Text & Links**: Send URLs, code snippets, or notes between devices in real time over Server-Sent Events (SSE) with one-tap copy.
- **Security & Permissions**:
  - Auto-generated 4-digit PIN embedded in the QR link (`/?pin=XXXX`) for instant one-scan authentication (`HttpOnly` session cookies + `timingSafeEqual`).
  - `--read-only` (disable uploads & deletes) and `--no-delete` (allow uploads, disable deletes).
  - Optional `--https` (self-signed cert via `openssl` or `--cert` / `--key`).
  - Path traversal protection, filename sanitization, and automatic collision deduplication (`photo (1).jpg`).

## Quick Start

```bash
git clone https://github.com/Abdulwaliy/local-wifi-transfer.git
cd local-wifi-transfer
node src/cli.js
```

## CLI Options

| Flag | Description | Default |
| --- | --- | --- |
| `-d, --dir <path>` | Folder to share and receive uploads | `./shared` |
| `-p, --port <port>` | Port to listen on | `8080` |
| `--pin <code>` | Set a custom pairing PIN | Random 4-digit PIN |
| `--no-pin` | Disable PIN authentication | Off |
| `--read-only` | Disable uploads and file deletions | Off |
| `--no-delete` | Allow uploads but disable file deletions | Off |
| `--no-mdns` | Disable `wifidrop.local` mDNS responder | Off |
| `--https` | Serve over HTTPS (uses `openssl` or `--cert`/`--key`) | Off |
| `--cert <path>` | TLS certificate path (enables `--https`) | — |
| `--key <path>` | TLS private key path (enables `--https`) | — |
| `-h, --help` | Show CLI help | — |

## Windows Explorer Right-Click Integration

You can drag any folder onto `scripts/share-folder.bat` to share it, or add **"Share with Wi-Fi Drop"** to your Windows Explorer folder right-click menu:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows-context-menu.ps1
```

To remove it later:
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-windows-context-menu.ps1
```

## Troubleshooting

- **Other device cannot open the link**:
  - Ensure both devices are on the **same Wi-Fi network**.
  - Allow **Node.js** (or TCP port `8080`) through **Windows Defender Firewall** on Private/Public networks.
  - On campus, office, or hotel Wi-Fi (`172.16.x.x` or guest networks), **AP / Client Isolation** may block device-to-device traffic. Use a **Mobile Hotspot** on your PC or phone and connect both devices to it.

## Project Structure

```text
local-wifi-transfer/
├── public/
│   ├── index.html     # Mobile-first web UI & lightbox
│   ├── styles.css     # Dark-mode responsive styling
│   └── app.js         # Folder upload, thumbnails, ZIP, SSE live sync
├── scripts/
│   ├── share-folder.bat
│   ├── install-windows-context-menu.ps1
│   └── uninstall-windows-context-menu.ps1
├── src/
│   ├── cli.js         # CLI entrypoint, IP watcher, TLS loader
│   ├── mdns.js        # Zero-dependency mDNS (.local) responder
│   ├── network.js     # LAN/Wi-Fi IPv4 interface detection
│   ├── qr.js          # Zero-dependency ISO/IEC 18004 QR generator
│   ├── security.js    # Path safety, sanitization, MIME types
│   ├── server.js      # HTTP/HTTPS server, streaming, SSE
│   └── zip.js         # Zero-dependency streaming ZIP generator
├── test/
│   ├── qr.test.js     # QR matrix, SVG, ASCII, capacity tests
│   └── server.test.js # Auth, subfolder, ZIP, permissions, mDNS tests
└── package.json
```

## Running Tests

```bash
node --test test/*.test.js
```

## License

MIT
