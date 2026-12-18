import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import { SettingsModal } from "./SettingsModal";

it("defaults to confirmations and saves the global operations preference", () => {
  useAppStore.getState().setSettingsTab("operations");
  render(<SettingsModal />);
  const toggle = screen.getByRole("switch", { name: "Confirm operations" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  expect(useAppStore.getState().confirmOperations).toBe(false);
  expect(localStorage.getItem("confirmOperations")).toBe("false");
  fireEvent.click(toggle);
  expect(localStorage.getItem("confirmOperations")).toBe("true");
  localStorage.removeItem("confirmOperations");
});
