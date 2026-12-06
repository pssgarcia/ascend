import mark from "@ascend/brand/mark.svg?raw";

// The brand mark (D78) served from `@ascend/brand`, for the favicon.
export const GET = () => new Response(mark, { headers: { "Content-Type": "image/svg+xml" } });
