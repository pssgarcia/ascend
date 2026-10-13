import "../src/core/polyfills";

jest.mock("expo-crypto", () => ({ randomUUID: () => require("crypto").randomUUID() }));
jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("expo-router", () => {
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
  const params: { current: Record<string, string> } = { current: {} };
  return {
    __router: router,
    __params: params,
    useRouter: () => router,
    useLocalSearchParams: () => params.current,
  };
});
jest.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: "" } }));
jest.mock("expo-sharing", () => ({ isAvailableAsync: async () => false, shareAsync: async () => undefined }));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: async () => ({ canceled: true }) }));
