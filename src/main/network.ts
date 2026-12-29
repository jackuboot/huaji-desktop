import os from 'node:os';

export interface LanAddress {
  address: string;
  interfaceName: string;
  family: 'IPv4' | 'IPv6';
  preferred: boolean;
}

function score(address: string, interfaceName: string): number {
  const name = interfaceName.toLowerCase();
  // Penalize obvious virtual adapters that cannot reach a real phone over Wi-Fi.
  if (/vmware|virtualbox|hyper-v|vethernet|wsl|loopback|tunnel|teredo/i.test(name)) return -100;
  if (address.startsWith('192.168.')) return 30;
  if (address.startsWith('10.')) return 20;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 15;
  if (!address.includes(':')) return 5;
  return 0;
}

/** Return non-internal LAN addresses, IPv4 preferred, most likely Wi-Fi first. */
export function lanAddresses(): LanAddress[] {
  const interfaces = os.networkInterfaces();
  const found: LanAddress[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const item of list) {
      if (item.internal) continue;
      if (item.family !== 'IPv4' && item.family !== 'IPv6') continue;
      // Prefer link-local / private IPv6 over global unicast for LAN pairing.
      if (item.family === 'IPv6' && !/^(fe80|fd|fc)/i.test(item.address)) continue;
      const rank = score(item.address, name);
      // Exclude virtual adapters (WSL / Hyper-V / VMware) that phones cannot reach.
      if (rank < 0) continue;
      found.push({
        address: item.address,
        interfaceName: name,
        family: item.family,
        preferred: rank > 0,
      });
    }
  }
  return found.sort((a, b) => score(b.address, b.interfaceName) - score(a.address, a.interfaceName));
}

/** Pick the single best address for the QR code; IPv4 preferred for iOS Safari. */
export function primaryLanAddress(): LanAddress | undefined {
  return lanAddresses().find((a) => a.family === 'IPv4' && a.preferred) ?? lanAddresses()[0];
}
