/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    domains: ['ilurxcoxajeoxujattar.supabase.co'],
  },
  webpack: (config) => {
    // pdf.js（請求書PDFの文字の読み取り）が、ブラウザでは使わない canvas を探してビルドが止まるのを防ぐ
    config.resolve.alias.canvas = false
    return config
  },
};

module.exports = nextConfig;
