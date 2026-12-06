import { createRoot } from "react-dom/client";

import { Api, takeToken } from "./api.js";
import { App } from "./App.js";
import { startTheme } from "./theme.js";

startTheme();

const root = document.getElementById("root");
if (root) createRoot(root).render(<App api={new Api(takeToken())} />);
