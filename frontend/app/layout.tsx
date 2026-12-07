import type { Metadata, Viewport } from "next";
import { AssistantStatusProvider } from "@/components/AssistantStatusProvider";
import { BackToTop } from "@/components/BackToTop";
import { ChatAssistant } from "@/components/ChatAssistant";
import { Header } from "@/components/Header";
import { LanguageProvider } from "@/components/LanguageProvider";
import { ProfilePicker } from "@/components/ProfilePicker";
import { SystemStatusBanner } from "@/components/SystemStatusBanner";
import { SystemStatusProvider } from "@/components/SystemStatusProvider";
import { UserProvider } from "@/components/UserProvider";
import { i18nFor } from "@/lib/i18n";
import { getContentLanguage, getI18n } from "@/lib/i18n/server";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return {
    title: { default: "DCIC-Flix", template: "%s · DCIC-Flix" },
    description: t("meta.description"),
  };
}

export const viewport: Viewport = {
  themeColor: "#070912",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const language = await getContentLanguage();
  return (
    <html lang={i18nFor(language).lang}>
      <body>
        <SystemStatusProvider>
          <UserProvider>
            <AssistantStatusProvider>
              <LanguageProvider initial={language}>
                <Header />
                <main>{children}</main>
                <ProfilePicker />
                <SystemStatusBanner />
                <BackToTop />
                <ChatAssistant />
              </LanguageProvider>
            </AssistantStatusProvider>
          </UserProvider>
        </SystemStatusProvider>
      </body>
    </html>
  );
}
