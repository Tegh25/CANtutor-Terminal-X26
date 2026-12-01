/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The dev badge sits on top of the studio's command chips; keep the UI clean.
  devIndicators: false,
  // `npm run build:ui` writes a static copy of the site to web/out, which the backend serves
  // at http://localhost:8000: one address, one process, no Node needed to run the editor.
  ...(process.env.CUT_STATIC_EXPORT === "1" ? { output: "export", trailingSlash: true } : {}),
};
export default nextConfig;
