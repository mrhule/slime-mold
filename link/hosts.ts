/**
 * Which machines the link will talk to. The games are made for one network, so anything that decides where to connect
 * or who may connect is limited to this computer and private network addresses.
 */

/** the host part of "host:port" or "[v6]:port", lower case, without brackets */
export function hostnameOf(hostPort: string): string {
  const h = hostPort.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']') < 0 ? undefined : h.indexOf(']'));
  const colons = h.split(':').length - 1;
  return colons === 1 ? h.slice(0, h.indexOf(':')) : h; // a bare IPv6 address has many colons and no port
}

const LOCAL_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:localhost|local)$/;

/** true when `hostPort` either has no port or has a valid decimal port in 1..65535 */
function validPort(hostPort: string): boolean {
  const h = hostPort.trim();
  const check = (p: string): boolean => /^[1-9]\d{0,4}$/.test(p) && Number(p) <= 65535;
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end < 0) return false;
    const rest = h.slice(end + 1);
    return rest === '' || (rest.startsWith(':') && check(rest.slice(1)));
  }
  const colons = h.split(':').length - 1;
  if (colons === 1) return check(h.slice(h.indexOf(':') + 1));
  return colons === 0 || h.includes(':');
}

/** this computer, a .local name, or an address from a private range (10.x, 172.16-31.x, 192.168.x, link-local, IPv6 local) */
export function isPrivateHost(hostPort: string): boolean {
  const h = hostnameOf(hostPort);
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || LOCAL_NAME.test(h)) return true;
  // disallow leading zeros so octal IPv4 forms (e.g. 010.x or 172.016.x) cannot slip past
  const v4 = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return false;
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  return /^(?:f[cd][0-9a-f]{2}|fe80):[0-9a-f:]+$/.test(h);
}

/**
 * A browser always says which page opened a WebSocket. Refuse the ones opened by a page from somewhere else on the
 * internet (so a website cannot talk to the relay running on this computer), and allow this computer, private
 * addresses (the other game on the LAN) and a page served from the same host. A client with no Origin is not a browser.
 */
export function originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
  return isPrivateHost(o.host) || (!!hostHeader && hostnameOf(o.host) === hostnameOf(hostHeader));
}

/** the relay a page may use: the one named by ?relay= only if it is on this computer or a private network, else the page's own */
export function pickRelay(param: string | null, ownHost: string): string {
  if (param && /^[\w.-]+(:\d+)?$|^\[[0-9a-f:]+\](:\d+)?$/i.test(param) && validPort(param) && isPrivateHost(param)) return param;
  return ownHost;
}
