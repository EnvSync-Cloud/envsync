import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  beginDeviceAction,
  endDeviceAction,
  showDeviceApprove,
  type SessionDeviceView,
} from "./device-approval";
import { SignedInDeviceRow } from "./device-row";

const pendingDevice: SessionDeviceView = {
  id: "device-1",
  label: "CLI",
  client_id: "envsync-cli",
  created_at: "2026-12-07T00:00:00.000Z",
  last_used_at: "2026-12-07T00:00:00.000Z",
  current: false,
  approval_status: "pending",
};

function rowMarkup(device: SessionDeviceView, deviceApproval: boolean) {
  return renderToStaticMarkup(
    createElement(SignedInDeviceRow, {
      device,
      deviceApproval,
      pendingAction: null,
      onApprove: () => {},
      onRevoke: () => {},
    }),
  );
}

describe("device approval on the signed-in devices card", () => {
  test("flag off hides approve and keeps sign out", () => {
    expect(showDeviceApprove(pendingDevice, undefined)).toBe(false);
    expect(showDeviceApprove(pendingDevice, false)).toBe(false);
    const html = rowMarkup(pendingDevice, false);
    expect(html).toContain('data-testid="revoke-device"');
    expect(html).toContain("Sign out");
    expect(html).not.toContain('data-testid="approve-device"');
    expect(html).not.toContain("Waiting for approval");
  });

  test("flag on shows approve only for a pending device and keeps sign out", () => {
    expect(showDeviceApprove(pendingDevice, true)).toBe(true);
    expect(
      showDeviceApprove({ ...pendingDevice, approval_status: "active" }, true),
    ).toBe(false);
    expect(showDeviceApprove({ ...pendingDevice, approval_status: undefined }, true)).toBe(
      false,
    );

    const pending = rowMarkup(pendingDevice, true);
    expect(pending).toContain('data-testid="approve-device"');
    expect(pending).toContain("Waiting for approval");
    expect(pending).toContain('data-testid="revoke-device"');
    expect(pending).toContain("Sign out");

    const active = rowMarkup({ ...pendingDevice, approval_status: "active" }, true);
    expect(active).not.toContain('data-testid="approve-device"');
    expect(active).not.toContain("Waiting for approval");
    expect(active).toContain('data-testid="revoke-device"');
  });

  test("one device action does not clear another device", () => {
    const started = beginDeviceAction({}, "device-a", "approve");
    expect(started).toEqual({ "device-a": "approve" });
    const both = beginDeviceAction(started ?? {}, "device-b", "revoke");
    expect(both).toEqual({ "device-a": "approve", "device-b": "revoke" });
    expect(beginDeviceAction(both ?? {}, "device-a", "approve")).toBeNull();
    expect(endDeviceAction(both ?? {}, "device-a")).toEqual({ "device-b": "revoke" });
    expect(endDeviceAction({ "device-b": "revoke" }, "device-a")).toEqual({
      "device-b": "revoke",
    });
  });

  test("a pending action disables that row until it finishes", () => {
    const html = renderToStaticMarkup(
      createElement(SignedInDeviceRow, {
        device: pendingDevice,
        deviceApproval: true,
        pendingAction: "approve",
        onApprove: () => {},
        onRevoke: () => {},
      }),
    );
    expect(html).toContain("Approving…");
    expect(html.match(/disabled=""/g)?.length).toBe(2);
  });
});
