import assert from "node:assert/strict";
import test from "node:test";
import { homeCommand } from "../src/services/home";
import { AISpeaker } from "../src/services/speaker/ai";

const config = {
  HA_URL: "http://ha.test:8123", HA_TOKEN: "test",
  HA_AC_ENTITY: "climate.ac", HA_FLOOR_ENTITY: "climate.floor",
  HA_DRY_RUN: "false",
};
const msg = (text: string) => ({ text, timestamp: Date.now() });

test("disabled by default and ordinary chat stays with MiGPT", () => {
  assert.equal(homeCommand({}), undefined);
  assert.equal(homeCommand(config)!.match(msg("请问空调怎么制冷")), false);
  assert.equal(homeCommand(config)!.match(msg("请讲个故事")), false);
});

test("only explicit supported commands reach the mapped HA service", async t => {
  const writes: any[] = [];
  let state = "heat", unit = "°C", code = 200;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, config.HA_URL);
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test");
    assert.equal(init.redirect, "error");
    if (init.method === "POST") writes.push([url.pathname, JSON.parse(String(init.body))]);
    return Response.json(url.pathname === "/api/config" ? { unit_system: { temperature: unit } } : {
      state, attributes: { hvac_modes: ["heat", "cool"], temperature: 24,
        current_temperature: 21, min_temp: 10, max_temp: 32, target_temp_step: 0.5 },
    }, { status: code });
  });
  const command = homeCommand(config)!;
  async function say(text: string, cmd = command) {
    assert(cmd.match(msg(text)), text);
    return (await cmd.run(msg(text)))?.text ?? "";
  }
  assert.match(await say("请打开美的空调"), /已发送/);
  await say("请把空调调到二十六度");
  await say("空调切换到制冷模式");
  await say("地暖设为22.5度");
  await say("关闭涂鸦地暖", homeCommand({ ...config, HA_FLOOR_ENTITY: "switch.floor" }));
  assert.deepEqual(writes, [
    ["/api/services/climate/turn_on", { entity_id: "climate.ac" }],
    ["/api/services/climate/set_temperature", { entity_id: "climate.ac", temperature: 26 }],
    ["/api/services/climate/set_hvac_mode", { entity_id: "climate.ac", hvac_mode: "cool" }],
    ["/api/services/climate/set_temperature", { entity_id: "climate.floor", temperature: 22.5 }],
    ["/api/services/switch/turn_off", { entity_id: "switch.floor" }],
  ]);
  assert.match(await say("地暖现在多少度？"), /当前21度，设定24度/);
  assert.match(await say("打开空调", homeCommand({ ...config, HA_DRY_RUN: undefined })), /预演/);
  for (const text of ["别打开空调", "请不要关地暖", "打开空调和地暖", "打开空调？",
    "地暖调到29度", "地暖调到9度", "空调调到25.3度", "地暖制冷", "空调除湿"]) {
    assert.doesNotMatch(await say(text), /已发送/);
  }
  await command.run({ text: "打开空调", timestamp: Date.now() - 60000 });
  unit = "°F";
  assert.match(await say("地暖调到22度"), /摄氏度/);
  state = "unavailable";
  assert.match(await say("请打开空调"), /不可用/);
  code = 401;
  assert.match(await say("打开地暖"), /无法确认/);
  assert.equal(writes.length, 5);
});

test("device commands take priority over wake and exit, even without a TTS record", async () => {
  process.env.HA_AC_ENTITY = config.HA_AC_ENTITY;
  const speaker = new AISpeaker({ userId: "test", password: "test", did: "test" });
  const record = { query: "打开空调", answers: [], time: Date.now() };
  speaker.MiNA = { getConversations: async () => ({ records: [record] }) } as any;
  assert.equal((await speaker.getMessages())[0].text, record.query);
  assert(speaker.commands[0].match(msg(record.query)));
  speaker.keepAlive = true;
  assert(speaker.commands[0].match(msg("关闭地暖")));
});
