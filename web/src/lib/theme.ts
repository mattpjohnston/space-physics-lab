import { useEffect, useState } from "react";

export function useLabTheme(): { isDark: boolean; toggleTheme: () => void } {
  const [isDark, setIsDark] = useState(true);

  useEffect(() => {
    const syncResolvedTheme = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      let stored: string | null = null;
      try {
        stored = localStorage.getItem("color-scheme");
      } catch {
        stored = null;
      }
      const content = stored === "light" || stored === "dark" ? stored : "dark";
      if (meta) {
        meta.content = content;
      }
      document.documentElement.style.colorScheme = "";
      setIsDark(content !== "light");
    };

    syncResolvedTheme();
    window.addEventListener("storage", syncResolvedTheme);
    return () => {
      window.removeEventListener("storage", syncResolvedTheme);
    };
  }, []);

  const toggleTheme = () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const nextDark = !isDark;
    const targetLiteral = nextDark ? "dark" : "light";
    try {
      localStorage.setItem("color-scheme", targetLiteral);
    } catch {
      // Ignore storage quota blocks
    }
    if (meta) meta.content = targetLiteral;
    setIsDark(nextDark);
  };

  return { isDark, toggleTheme };
}
