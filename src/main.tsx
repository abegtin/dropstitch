import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { DropstitchApp } from "@/components/dropstitch/DropstitchApp";
import { ErrorBoundary } from "@/components/dropstitch/ErrorBoundary";

function Root() {
  const [gen, setGen] = useState(0);
  return (
    <ErrorBoundary key={gen} onReset={() => setGen((g) => g + 1)}>
      <DropstitchApp />
    </ErrorBoundary>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
