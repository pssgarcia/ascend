import mark from "../../../mobile/assets/brand/mark.svg?raw";

// The brand mark (D78) served from the app's own file, for the favicon.
export const GET = () => new Response(mark, { headers: { "Content-Type": "image/svg+xml" } });
