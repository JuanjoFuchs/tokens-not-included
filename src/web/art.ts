// ONE DOWNLOAD PER ART FILE (JJ: "Why does the colony take so long to render?"): the roster's faces and the
// colony's sheets are the same files, and the server's no-cache made the second ask a second download. Each file is fetched
// once here, and whoever asks first starts it, so the faces' early asks have the colony's sheets on the way too.
const blobs = new Map<string, Promise<Blob>>();

export function artBlob(url: string, priority: RequestPriority = "auto"): Promise<Blob> {
  let p = blobs.get(url);
  if (!p) {
    p = fetch(url, { priority }).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`${url}: ${r.status}`))));
    blobs.set(url, p);
  }
  return p;
}

/** Forget a file once it's decoded and nobody else will ask (the HD strips, which come and go). */
export function forgetArt(url: string) { blobs.delete(url); }
