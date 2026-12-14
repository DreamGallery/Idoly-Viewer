// Print a single custom Block rule for a dedicated R2 hostname. This command
// needs neither account credentials nor network access. It never deploys.
import { pathToFileURL } from 'node:url';

export function resourceGuard(host, prefix = 'idoly-v1') {
  if (typeof host !== 'string' || host.length > 253 || !host.includes('.') ||
      !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw new Error('Expected the dedicated resource hostname, without scheme, port or path');
  }
  if (typeof prefix !== 'string' || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(prefix) || prefix.length > 256) {
    throw new Error('Invalid R2 prefix');
  }
  const media = '/' + prefix + '/media/';
  const downloads = '/' + prefix + '/downloads/';
  // Both the prefix and SHA-256 segment are ASCII. Cloudflare substring
  // uses byte indices. Avoid paid regex operators and leave Range untouched.
  const slash = media.length + 64;
  return `(http.host eq "${host}" and (
  not (http.request.method in {"GET" "HEAD" "OPTIONS"}) or
  http.request.uri.query ne "" or
  not (
    (starts_with(http.request.uri.path, "${media}") and
      substring(http.request.uri.path, ${slash}, ${slash + 1}) eq "/" and
      not (substring(http.request.uri.path, ${media.length}, ${slash}) contains "/") and
      not (substring(http.request.uri.path, ${slash + 1}) contains "/") and
      http.request.uri.path.extension in {"bin" "gz" "flac" "ogg" "mp3" "m4a" "wav" "mp4" "webm" "webp" "jpg" "jpeg" "png" "svg"}) or
    ((http.request.uri.path strict wildcard "${downloads}idoly-resources-r*.tar.gz" or
      http.request.uri.path strict wildcard "${downloads}campus-resources-r*.tar.gz") and
      not (substring(http.request.uri.path, ${downloads.length}) contains "/"))
  )
))`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(resourceGuard(process.argv[2], process.argv[3]));
}
