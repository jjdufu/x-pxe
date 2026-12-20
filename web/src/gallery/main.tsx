import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "../components/ui/toast";
import { applyTheme } from "../theme/state";
import { Gallery } from "./Gallery";
import "../styles/app.css";

const params = new URLSearchParams(window.location.search);
applyTheme(params.get("mode") === "dark" ? "dark" : "light");

const container = document.getElementById("root");
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <Gallery />
      <Toaster />
    </StrictMode>,
  );
}
