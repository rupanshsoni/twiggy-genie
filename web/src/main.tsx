import "@fontsource-variable/anek-latin/standard.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { GroupPage } from "./Group";

const group = /^\/g\/([A-Za-z0-9]+)/.exec(location.pathname);
createRoot(document.getElementById("root")!).render(group ? <GroupPage code={group[1]!.toUpperCase()} /> : <App />);
