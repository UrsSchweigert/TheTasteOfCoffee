// Which network addresses a picture fetch may connect to (M7-T93; ADR 0072
// option A2, the SSRF guard). The server fetches an address a third party
// named, so it may only reach the public internet: never a private, loopback,
// link-local, shared, documentation, multicast or reserved address, and never
// the metadata address of a cloud host (169.254.169.254 is link-local;
// fd00:ec2::254 is in fc00::/7).
//
// - IPv4: an allow-list by exclusion of every special-purpose block of the
//   IANA registry.
// - IPv6: only global unicast 2000::/3 is allowed, minus the special blocks
//   inside it (IETF protocol assignments 2001::/23 with Teredo, documentation
//   2001:db8::/32 and 3fff::/20, 6to4 2002::/16). IPv4-mapped (::ffff:a.b.c.d)
//   and NAT64 (64:ff9b::/96) forms are not global unicast and so refused too.
// - Anything that does not parse is refused ("not public" is the default).
import { isIPv4, isIPv6 } from 'node:net';

/** [network, prefix length] of the IPv4 blocks that are not public. */
const IPV4_BLOCKS: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // shared address space (carrier-grade NAT)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, the cloud metadata address
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay (deprecated)
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and the broadcast address
];

function ipv4Number(address: string): number | undefined {
  const parts = address.split('.');
  if (parts.length !== 4) return undefined;
  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    value = value * 256 + octet;
  }
  return value;
}

function inBlock(value: number, network: string, prefix: number): boolean {
  const base = ipv4Number(network);
  if (base === undefined) return false;
  const size = 2 ** (32 - prefix);
  return Math.floor(value / size) === Math.floor(base / size);
}

function isPublicIpv4(address: string): boolean {
  const value = ipv4Number(address);
  if (value === undefined) return false;
  return !IPV4_BLOCKS.some(([network, prefix]) => inBlock(value, network, prefix));
}

/** The eight 16-bit groups of an IPv6 address, or undefined. A zone id ("%eth0") is not accepted. */
function ipv6Groups(address: string): number[] | undefined {
  if (address.includes('%') || !isIPv6(address)) return undefined;
  let text = address;
  // An embedded IPv4 tail (::ffff:1.2.3.4) is two groups.
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = ipv4Number(tail);
    if (v4 === undefined) return undefined;
    text = `${text.slice(0, lastColon + 1)}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] === '' ? [] : (halves[0] ?? '').split(':');
  const rest = halves.length === 2 ? (halves[1] === '' ? [] : (halves[1] ?? '').split(':')) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return undefined;
  const groups = [...head, ...(halves.length === 2 ? Array<string>(missing).fill('0') : []), ...rest].map((group) => (/^[0-9a-fA-F]{1,4}$/.test(group) ? parseInt(group, 16) : -1));
  return groups.length === 8 && groups.every((group) => group >= 0) ? groups : undefined;
}

function isPublicIpv6(address: string): boolean {
  const groups = ipv6Groups(address);
  const first = groups?.[0];
  const second = groups?.[1];
  if (groups === undefined || first === undefined || second === undefined) return false;
  // Global unicast only: 2000::/3.
  if (first < 0x2000 || first > 0x3fff) return false;
  // 2001::/23 (protocol assignments, Teredo, ORCHID, ...), 2001:db8::/32 (documentation).
  if (first === 0x2001 && (second < 0x0200 || second === 0x0db8)) return false;
  // 2002::/16 (6to4: embeds an IPv4 address that could be private).
  if (first === 0x2002) return false;
  // 3fff::/20 (documentation).
  if (first === 0x3fff && second < 0x1000) return false;
  return true;
}

/** True only for an IPv4 or IPv6 address that is on the public internet. Anything else, including a text that is no address, is false. */
export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return isPublicIpv4(address);
  if (isIPv6(address)) return isPublicIpv6(address);
  return false;
}
