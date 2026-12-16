/**
 * Host helpers shared by environment validation and MongoDB target selection.
 * Pure (no I/O); never returns or logs credentials.
 */
export const PRODUCTION_MONGO_HOST = 'cluster0.cs55qvs.mongodb.net';

/**
 * Atlas reaches ONE cluster under several host names: the SRV name (`cluster0.<id>.mongodb.net`), every shard seed of a
 * non-SRV URI (`cluster0-shard-00-00.<id>.mongodb.net`) and private-endpoint variants (`...-pri.<id>.mongodb.net`). Comparing
 * exact host strings would treat these as different clusters, so *.mongodb.net hosts are compared by cluster identity instead.
 * Other clusters in the same Atlas project (`cluster1.<id>...`) keep a different identity. Custom DNS aliases and Atlas
 * PrivateLink names (`pl-*`) cannot be resolved from a URI alone and are NOT detected.
 */
export function clusterKey(host: string): string {
  const h = normalizeHost(host);
  if (!h.endsWith('.mongodb.net')) return h;
  const dot = h.indexOf('.');
  return h.slice(0, dot).replace(/(?:-shard-\d{2}-\d{2})?(?:-pri)?$/, '') + h.slice(dot);
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.+$/, '');
}

/** Every host in a mongodb:// or mongodb+srv:// URI, without credentials or ports. */
export function mongoHosts(uri: string): string[] {
  const match = /^mongodb(?:\+srv)?:\/\/([^/?#]*)/i.exec(uri.trim());
  if (!match) return [];
  const authority = match[1].slice(match[1].lastIndexOf('@') + 1);
  return authority.split(',').map((entry) => {
    const value = entry.trim();
    const ipv6 = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
    if (ipv6) return normalizeHost(ipv6[1]);
    return normalizeHost(value.replace(/:\d+$/, ''));
  }).filter(Boolean);
}

export function isLocalHost(host: string): boolean {
  const value = normalizeHost(host).replace(/^\[|\]$/g, '');
  const isLoopbackV4 = (candidate: string): boolean => {
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(candidate);
    return !!ipv4 && ipv4.slice(1).every((part) => Number(part) <= 255) && Number(ipv4[1]) === 127;
  };
  const mappedIpv4 = /^::ffff:(.+)$/.exec(value)?.[1];
  const isMappedLoopback = !!mappedIpv4 && isLoopbackV4(mappedIpv4);
  return value === 'localhost' || isLoopbackV4(value) || isMappedLoopback || value === '::1' ||
    value === '0.0.0.0' || value.endsWith('.localhost') || value.endsWith('.local');
}

export const pointsAtProduction = (uri: string): boolean =>
  mongoHosts(uri).some((host) => clusterKey(host) === clusterKey(PRODUCTION_MONGO_HOST));

export const pointsAtLocalHost = (uri: string): boolean =>
  mongoHosts(uri).some(isLocalHost);

/** Cluster-identity overlap check (SRV and shard-style names of one Atlas cluster count as the same). Custom DNS aliases cannot be proven equivalent from a URI alone. */
export function sharesMongoHost(leftUri: string, rightUri: string): boolean {
  const rightClusters = new Set(mongoHosts(rightUri).map(clusterKey));
  return mongoHosts(leftUri).some((host) => rightClusters.has(clusterKey(host)));
}
