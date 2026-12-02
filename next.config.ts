import type { NextConfig } from "next";

/**
 * Sent with every response. These close the gaps that need no per-page work:
 * another site cannot put the app in a frame and trick a click out of someone
 * (the screens hold case records), a response is not reinterpreted as another
 * type, forms and <base> stay on this origin, and device features the app
 * never uses are switched off. The microphone stays on for voice notes.
 *
 * Which scripts may run is not restricted here: that needs a per-request nonce
 * and has to be tried against Google sign-in and the on-device models first.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
