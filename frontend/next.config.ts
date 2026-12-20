import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 純靜態網站（out/），部署到 GitHub Pages；資料在 public/data/
  output: "export",
  // GitHub Pages 的專案網址是 /<repo 名稱>/，由部署流程設定；本機留空
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
