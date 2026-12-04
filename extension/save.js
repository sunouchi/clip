/**
 * Makes a URL for a PDF, so that Chrome can save it. Runs in an offscreen
 * document, because a service worker cannot make URLs for blobs.
 *
 * The URL lives as long as this document; the service worker closes it once
 * Chrome has saved the file.
 */

const channel = new BroadcastChannel('clip-save');

channel.onmessage = ({ data }) => {
  try {
    channel.postMessage({ url: URL.createObjectURL(data.pdf) });
  } catch (error) {
    channel.postMessage({ error: String(error?.message ?? error) });
  }
};
