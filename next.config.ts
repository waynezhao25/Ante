import type { NextConfig } from "next";

const config: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "13mb" } },
  outputFileTracingIncludes: {
    "/pacts": ["./node_modules/@seydx/node-av-ffmpeg-lgpl-linux-x64/**/*"],
  },
};
export default config;
