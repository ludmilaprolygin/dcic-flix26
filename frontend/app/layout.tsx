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
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "DCIC-Flix", template: "%s · DCIC-Flix" },
  description: "Catálogo de películas con reseñas de la comunidad y recomendaciones personalizadas.",
};

export const viewport: Viewport = {
  themeColor: "#070912",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <SystemStatusProvider>
          <UserProvider>
            <AssistantStatusProvider>
              <LanguageProvider>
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
