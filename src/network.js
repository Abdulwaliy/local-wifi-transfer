import os from 'node:os';

const VIRTUAL_IFACE_PATTERN = /vethernet|wsl|docker|virtualbox|vbox|vmware|hyper-v|loopback|tailscale|zerotier|tun|tap/i;
const WIFI_IFACE_PATTERN = /wi-?fi|wlan|wireless|en0|wlp/i;

/**
 * Returns non-internal IPv4 network interfaces sorted by likelihood of being
 * the active Wi-Fi / LAN interface.
 */
export function getLocalIPv4Addresses() {
  const ifaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      // Skip link-local 169.254.x.x
      if (entry.address.startsWith('169.254.')) continue;

      let score = 0;
      if (WIFI_IFACE_PATTERN.test(name)) score += 100;
      if (/ethernet|eth|en\d/i.test(name)) score += 50;
      if (VIRTUAL_IFACE_PATTERN.test(name)) score -= 100;
      if (entry.address.startsWith('192.168.')) score += 30;
      else if (entry.address.startsWith('10.')) score += 20;
      else if (entry.address.startsWith('172.')) score += 10;

      candidates.push({ name, address: entry.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

export function getPrimaryLocalIP() {
  const list = getLocalIPv4Addresses();
  return list.length > 0 ? list[0].address : '127.0.0.1';
}
