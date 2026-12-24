// Read-only diagnostics. Do not log credentials, response bodies or account data.
const env = process.env;
function report(label, ok, detail) {
  console.log((ok ? "通过 " : "失败 ") + label + "  " + detail);
  if (!ok) process.exitCode = 1;
}
async function read(url, token) {
  const res = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}
function failure(label, err) {
  report(label, false, /^HTTP \d+$/.test(err.message) ? err.message : "请检查地址、网络和证书");
}
const missing = ["MI_USER", "MI_PASS", "MI_DID"].filter(key => !env[key]);
report("小米配置", !missing.length, missing.length ? "缺少 " + missing.join(", ") : "字段齐全，未尝试登录");
if (env.OPENAI_API_KEY) {
  const model = env.OPENAI_MODEL || "gpt-6.3-astra";
  try {
    const base = (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    await read(base + "/models/" + encodeURIComponent(model), env.OPENAI_API_KEY);
    report("模型", true, model + " 可见，未发起付费对话");
  } catch (err) { failure("模型查询", err); }
} else report("模型", false, "缺少 OPENAI_API_KEY");
const entities = [env.HA_AC_ENTITY, env.HA_FLOOR_ENTITY].filter(Boolean);
if (!entities.length) console.log("未配置设备，跳过家庭助手检查");
else if (!env.HA_URL || !env.HA_TOKEN || new Set(entities).size !== entities.length) {
  report("家庭助手", false, "请检查地址、令牌和重复实体");
} else {
  console.log(env.HA_DRY_RUN === "false" ? "语音实控已启用，本次仅查询" : "语音预演模式");
  for (const id of entities) {
    if (!/^(climate|switch)\.[a-z0-9_]+$/.test(id)) {
      report("设备", false, "仅支持 climate 或 switch 实体");
      continue;
    }
    try {
      const get = path => read(new URL("/api/" + path, env.HA_URL), env.HA_TOKEN);
      const { state, attributes } = await get("states/" + id);
      if (id.startsWith("climate.") && (await get("config")).unit_system?.temperature !== "°C") {
        report(id, false, "温度单位不是摄氏度");
        continue;
      }
      report(id, !!state && !["unknown", "unavailable"].includes(state),
        [attributes.friendly_name, state, attributes.hvac_modes?.join("/")].filter(Boolean).join(" "));
    } catch (err) { failure(id, err); }
  }
}
