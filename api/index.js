import { createApp } from "./app.js";

const app = createApp();
const port = process.env.PORT || 8080;

app.listen(port, () => {
  console.log(`Financier frontend listening on port ${port}!`);
});
