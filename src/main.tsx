import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Clarivid UI error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            backgroundColor: "#0E0F11",
            color: "#F4F4F5",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px",
            textAlign: "center",
            fontFamily: "system-ui, -apple-system, sans-serif",
          }}
        >
          <h1 style={{ fontSize: "20px", fontWeight: 600, marginBottom: "8px" }}>
            Clarivid encountered a display error
          </h1>
          <p style={{ fontSize: "14px", color: "#9CA3AF", maxWidth: "420px", marginBottom: "20px" }}>
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem("clarivid_export_history_v1");
              } catch {
                // ignore
              }
              window.location.reload();
            }}
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: 600,
              backgroundColor: "#E5A93C",
              color: "#0E0F11",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer",
            }}
          >
            Reload Clarivid
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
