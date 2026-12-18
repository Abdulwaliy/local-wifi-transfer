import dgram from 'node:dgram';

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

function encodeDnsName(name) {
  const labels = name.replace(/\.$/, '').split('.');
  const parts = [];
  for (const label of labels) {
    const buf = Buffer.from(label, 'utf8');
    parts.push(Buffer.from([buf.length]), buf);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

function decodeDnsName(msg, offset) {
  const labels = [];
  let pos = offset;
  let jumped = false;
  let endOffset = offset;
  let safety = 0;

  while (pos < msg.length && safety++ < 64) {
    const len = msg[pos];
    if (len === 0) {
      if (!jumped) endOffset = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= msg.length) break;
      const ptr = ((len & 0x3f) << 8) | msg[pos + 1];
      if (!jumped) endOffset = pos + 2;
      pos = ptr;
      jumped = true;
    } else {
      pos += 1;
      if (pos + len > msg.length) break;
      labels.push(msg.subarray(pos, pos + len).toString('utf8'));
      pos += len;
      if (!jumped) endOffset = pos;
    }
  }

  return { name: labels.join('.').toLowerCase(), nextOffset: endOffset };
}

export function buildMdnsResponse(hostname, ip) {
  const nameBuf = encodeDnsName(hostname);
  const ipParts = ip.split('.').map((n) => Number.parseInt(n, 10) & 0xff);
  if (ipParts.length !== 4) return null;

  // Header: ID=0, Flags=0x8400 (Response + Authoritative), QD=0, AN=1, NS=0, AR=0
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(1, 6);

  // Answer: name, TYPE=A(1), CLASS=IN(1)|cache-flush(0x8000), TTL=60, RDLENGTH=4, RDATA=ip
  const tail = Buffer.alloc(14);
  tail.writeUInt16BE(1, 0); // TYPE A
  tail.writeUInt16BE(0x8001, 2); // CLASS IN + cache flush
  tail.writeUInt32BE(60, 4); // TTL 60s
  tail.writeUInt16BE(4, 8); // RDLENGTH
  tail[10] = ipParts[0];
  tail[11] = ipParts[1];
  tail[12] = ipParts[2];
  tail[13] = ipParts[3];

  return Buffer.concat([header, nameBuf, tail]);
}

/**
 * Starts a lightweight mDNS responder for `<hostname>` (default `wifidrop.local`).
 * Fails gracefully if multicast cannot be bound on the current host.
 */
export function startMdnsResponder({ hostname = 'wifidrop.local', getIp }) {
  const target = hostname.toLowerCase().replace(/\.$/, '');
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let active = false;

  socket.on('error', () => {
    // Multicast may be unavailable on some adapters; fail silently.
  });

  socket.on('message', (msg) => {
    if (msg.length < 12) return;
    const flags = msg.readUInt16BE(2);
    if ((flags & 0x8000) !== 0) return; // Ignore responses

    const qdCount = msg.readUInt16BE(4);
    let offset = 12;
    let shouldReply = false;

    for (let i = 0; i < qdCount && offset < msg.length; i++) {
      const decoded = decodeDnsName(msg, offset);
      offset = decoded.nextOffset;
      if (offset + 4 > msg.length) break;
      const qtype = msg.readUInt16BE(offset);
      offset += 4;
      if (decoded.name === target && (qtype === 1 || qtype === 255)) {
        shouldReply = true;
        break;
      }
    }

    if (shouldReply) {
      const ip = getIp();
      const pkt = buildMdnsResponse(target, ip);
      if (pkt) {
        socket.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_ADDR, () => {});
      }
    }
  });

  return {
    async start() {
      try {
        await new Promise((resolve, reject) => {
          socket.once('error', reject);
          socket.bind(MDNS_PORT, () => {
            socket.removeListener('error', reject);
            resolve();
          });
        });
        socket.addMembership(MDNS_ADDR);
        socket.setMulticastTTL(255);
        active = true;
        return true;
      } catch {
        try {
          socket.close();
        } catch {
          // Ignore
        }
        return false;
      }
    },
    announce() {
      if (!active) return;
      const pkt = buildMdnsResponse(target, getIp());
      if (pkt) {
        socket.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_ADDR, () => {});
      }
    },
    stop() {
      if (!active) return;
      active = false;
      try {
        socket.close();
      } catch {
        // Ignore
      }
    },
  };
}
