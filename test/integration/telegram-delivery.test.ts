import { expect, it, vi } from "vitest";
import {
  telegramChannel,
  type TelegramTransport,
} from "../../src/channels/telegram/index.ts";

it("delivers only to allowed chats and preserves the topic and reply target", async () => {
  const client = {
    fetchUpdates: vi.fn<TelegramTransport["fetchUpdates"]>(),
    sendMessage: vi
      .fn<TelegramTransport["sendMessage"]>()
      .mockResolvedValue([901]),
    sendTypingIndicator: vi.fn<TelegramTransport["sendTypingIndicator"]>(),
    download: vi.fn<TelegramTransport["download"]>(),
  };
  const { delivery } = telegramChannel({ allowedChatIds: [111], client });
  if (!delivery) {
    throw new Error("Telegram has no delivery");
  }
  for (const address of [
    "222",
    "0111",
    "-111",
    "not-a-chat",
    "111:0",
    "111:x",
    "111:7:1",
    "222:7",
  ]) {
    await expect(
      delivery.send({ channel: "telegram", address }, "secret", "t", "op"),
    ).rejects.toThrow("not an allowed private chat");
    await expect(
      delivery.typing?.({ channel: "telegram", address }),
    ).rejects.toThrow("not an allowed private chat");
  }
  expect(client.sendMessage).not.toHaveBeenCalled();
  expect(client.sendTypingIndicator).not.toHaveBeenCalled();
  await delivery.send(
    { channel: "telegram", address: "111" },
    "reply",
    "telegram:111",
    "op-1",
  );
  expect(client.sendMessage).toHaveBeenCalledExactlyOnceWith(111, "reply", {});
  await delivery.send(
    { channel: "telegram", address: "111:7", replyTo: "5" },
    "in topic",
    "telegram:111/topic:7",
    "op-2",
  );
  expect(client.sendMessage).toHaveBeenLastCalledWith(111, "in topic", {
    threadId: 7,
    replyTo: 5,
  });
  await delivery.typing?.({ channel: "telegram", address: "111:7" });
  expect(client.sendTypingIndicator).toHaveBeenCalledWith(111, 7);
});
