import { route, json } from "@/server/context";

/** Any other /api address: a JSON "Not found" (after the sign-in check), never the HTML 404 page. */
const notFound = route("signed-in", () => json({ error: "Not found" }, 404));
export { notFound as GET, notFound as POST, notFound as PUT, notFound as PATCH, notFound as DELETE };
