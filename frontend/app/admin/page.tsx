import type { Metadata } from "next";
import AdminApp from "@/components/AdminApp";

// 管理員後台：不給搜尋引擎收錄。資料都要登入後才由中繼站提供，頁面本身沒有任何金鑰。
export const metadata: Metadata = {
  title: "管理後台｜AccessCity 城市無礙通",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminApp />;
}
