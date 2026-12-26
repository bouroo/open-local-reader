import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/sarabun/400.css";
import "@fontsource/sarabun/700.css";
import "@fontsource/kanit/400.css";
import "@fontsource/comic-neue/700.css";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
