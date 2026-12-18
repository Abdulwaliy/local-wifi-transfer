# Local Wi-Fi File Transfer Tool (`Wi-Fi Drop`)

A fast, zero-dependency **local Wi-Fi file transfer** and **live text/link sharing** tool built with Node.js. Share files between Windows, macOS, Linux, iPhone, and Android using any web browser—no app installation required on the receiving device.

## Features

- **Zero External Dependencies**: Runs on pure Node.js (`>=20`) built-in modules. No `npm install` needed.
- **QR Code Pairing**: Automatically detects your active Wi-Fi/LAN IPv4 address and prints a scannable ASCII QR code in the terminal plus an SVG QR code in the web UI.
- **Auto-Login QR Links**: Generates a random 4-digit pairing PIN by default (`--pin` / `--no-pin`), embedded in the QR link (`/?pin=XXXX`) for instant one-scan authentication.
- **Streaming Uploads & Downloads**:
  - Streams uploads directly to disk with real-time progress bars, transfer speed (`MB/s`), and cancellation.
  - Supports HTTP `Range` requests (`206 Partial Content`) for resumable downloads and inline media playback/previews (images, video, audio, PDFs, text).
- **Live Quick Text & Links**: Send URLs, code snippets, or notes between devices in real time over Server-Sent Events (SSE) with one-tap copy.
- **Built-in Safety**:
  - Timing-safe PIN verification (`crypto.timingSafeEqual`) with `HttpOnly` session cookies.
  - Path traversal protection (`resolveSafePath`) and filename sanitization.
  - Automatic filename deduplication (`photo (1).jpg`) so existing files are never overwritten.

## Quick Start

```bash
git clone https://github.com/Abdulwaliy/local-wifi-transfer.git
cd local-wifi-transfer
node src/cli.js
```

When started, the terminal displays:
- **Local (PC)** URL (e.g. `http://localhost:8080/?pin=1234`)
- **Wi-Fi (Phone / Other Device)** URL (e.g. `http://192.168.1.42:8080/?pin=1234`)
- **4-digit PIN**
- **ASCII QR code** to scan with a phone camera

Open the **Wi-Fi** URL in a browser on any device connected to the same Wi-Fi network.

## CLI Options

| Flag | Description | Default |
| --- | --- | --- |
| `-d, --dir <path>` | Folder to share and receive uploads | `./shared` |
| `-p, --port <port>` | Port to listen on | `8080` |
| `--pin <code>` | Set a custom pairing PIN | Random 4-digit PIN |
| `--no-pin` | Disable PIN authentication | Off |
| `-h, --help` | Show CLI help | — |

### Examples

Share your Downloads folder on port `9000` with a custom PIN:
```bash
node src/cli.js -d ~/Downloads -p 9000 --pin 2468
```

Start on a trusted home network without a PIN:
```bash
node src/cli.js --no-pin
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
│   ├── index.html     # Mobile-first web UI
│   ├── styles.css     # Dark-mode responsive styling
│   └── app.js         # Upload queue, SSE live sync, QR modal
├── src/
│   ├── cli.js         # CLI entrypoint & terminal QR display
│   ├── network.js     # LAN/Wi-Fi IPv4 interface detection
│   ├── qr.js          # Zero-dependency ISO/IEC 18004 QR generator
│   ├── security.js    # Path safety, sanitization, MIME types
│   └── server.js      # HTTP server, streaming uploads/downloads, SSE
├── test/
│   ├── qr.test.js     # QR matrix, SVG, ASCII, capacity tests
│   └── server.test.js # Auth, upload, Range download, security tests
└── package.json
```

## Running Tests

```bash
node --test test/*.test.js
```

## License

MIT
