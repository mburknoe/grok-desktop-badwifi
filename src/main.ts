import "./lib/tokens.css";
import "./app.css";
import { mount } from "svelte";
import App from "./App.svelte";
import { commitChatLayout, loadChatLayout } from "./lib/chatLayout";
import { followChatTheme } from "./lib/chatTheme";
import { applyTheme, loadTheme } from "./lib/theme";

followChatTheme();
applyTheme(loadTheme());
commitChatLayout(loadChatLayout());
export default mount(App, { target: document.getElementById("app")! });
