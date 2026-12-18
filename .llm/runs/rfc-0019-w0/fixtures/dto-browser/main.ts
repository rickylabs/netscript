import { App, staticFiles } from "fresh";
import { h } from "preact";
import Form from "./Form.tsx";
export const app: App<unknown> = new App();
app.use(staticFiles());
app.get(
  "/",
  (ctx) => ctx.render(h("html", null, h("body", null, h(Form, {})))),
);
export default app;
