// Preloaded with `node --import` ahead of the Next.js standalone server
//
// A reverse proxy that pools upstream connections (ingress-nginx keeps them for
// 60 s) must not reuse one the server has just closed, or a POST gets a 502.
// Idle connections outlive that while serving and drop back to a short timeout
// on close(), so a stop does not wait for the long one
import http from "node:http";

const NODE_DEFAULT_MS = 5_000;
const SERVING_MS = 75_000;
const CLOSING_MS = 5_000;

const { listen, close } = http.Server.prototype;

// Next.js sets KEEP_ALIVE_TIMEOUT on the server before listen, so that and any
// other value set on purpose stay
http.Server.prototype.listen = function (...args) {
  const fromEnv = Number.parseInt(process.env.KEEP_ALIVE_TIMEOUT, 10) > 0;
  if (!fromEnv && this.keepAliveTimeout === NODE_DEFAULT_MS) this.keepAliveTimeout = SERVING_MS;
  return listen.apply(this, args);
};

http.Server.prototype.close = function (...args) {
  this.keepAliveTimeout = CLOSING_MS;
  this.prependListener("request", (_req, res) => {
    // Next's rewrite proxy copies the backend's Connection header or sets keep-alive
    const setHeader = res.setHeader;
    res.setHeader = (name, value) => (String(name).toLowerCase() === "connection" ? res : setHeader.call(res, name, value));
    setHeader.call(res, "Connection", "close");
  });
  return close.apply(this, args);
};
