import type { Metadata } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";

import { AuthProvider } from "@/components/AuthProvider";
import { ThemeSync } from "@/lib/preferences";

import "./globals.css";

const inter = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
  display: "swap",
});

// Áp chế độ sáng/tối trước khi vẽ giao diện để không bị nháy màu khi tải trang.
const THEME_BOOT_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem('saa-rag-preferences')||'{}');var t=p.theme||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;if(d){r.classList.add('dark');}r.dataset.theme=t;}catch(e){}})();`;

export const metadata: Metadata = {
  title: {
    default: "Chatbot RAG luyện thi AWS SAA-C03",
    template: "%s | AWS SAA-C03",
  },
  description:
    "Chatbot hỗ trợ tự học và luyện thi chứng chỉ AWS Certified Solutions Architect – Associate (SAA-C03).",
  icons: {
    icon: "/favicon.ico",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <AuthProvider>
          <ThemeSync />
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}
