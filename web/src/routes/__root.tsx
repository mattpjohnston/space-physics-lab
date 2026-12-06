import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import appCss from "../styles/app.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0" },
      {
        name: "description",
        content:
          "First-principles Space, Physics, and Scientific ML interactive laboratories grounded in NASA, ESA, and JPL archives.",
      },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
    title: "Space & Physics Lab — Orbital Mechanics & Kalman Estimation",
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang="en">
      <head>
        <meta id="app-color-scheme" name="color-scheme" content="light dark" />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var s=localStorage.getItem('color-scheme');if(s==='light'||s==='dark'){document.documentElement.style.colorScheme=s;}}catch{}",
          }}
        />
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
