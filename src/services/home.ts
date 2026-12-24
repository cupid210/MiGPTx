import type { SpeakerCommand } from "./speaker/speaker";

const modes: Record<string, string> = {
  制冷: "cool", 制热: "heat", 除湿: "dry", 送风: "fan_only", 自动: "auto",
};

type Device = "空调" | "地暖";
type Intent =
  | { action: "on" | "off" | "status" }
  | { action: "mode"; mode: string }
  | { action: "temperature"; value: number };

function numberOf(value: string) {
  if (/^\d/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const [a, b] = value.replace("两", "二").split("十");
  if (b === undefined) return digits.indexOf(a);
  return (a ? digits.indexOf(a) : 1) * 10 + (b ? digits.indexOf(b) : 0);
}

// Full utterances only. Never remove negation or allow arbitrary service names.
function parse(text: string, name: string): Intent | undefined {
  const s = text.replace(/^(?:请)?(?:帮我)?(?:把|将)?/, "");
  const matches = (v: string) => s === v + name || s === name + v;
  if (["打开", "开", "开启", "启动"].some(matches)) return { action: "on" };
  if (["关闭", "关", "关掉"].some(matches)) return { action: "off" };
  if (!s.startsWith(name)) return;
  const arg = s.slice(name.length);
  if (/^(?:现在)?的?(?:状态|温度|多少度|温度多少|温度是多少|开了吗|开着吗|关了吗)[？?]?$/.test(arg)) {
    return { action: "status" };
  }
  const mode = /^(?:切换到|调到|调成|设置为|设为|开启)?(制冷|制热|除湿|送风|自动)(?:模式)?$/.exec(arg);
  if (mode) return { action: "mode", mode: mode[1] };
  const temp = /^(?:温度)?(?:调到|调成|设为|设置为|设置到|设到|调至|设置|调)(\d{1,2}(?:\.\d)?|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])(?:摄氏度|度|℃)?$/.exec(arg);
  if (temp) return { action: "temperature", value: numberOf(temp[1]) };
}

type State = {
  state: string;
  attributes: {
    hvac_modes?: string[];
    temperature?: number;
    current_temperature?: number;
    target_temp_step?: number;
    min_temp?: number;
    max_temp?: number;
  };
};

async function control(env: NodeJS.ProcessEnv, device: Device, intent: Intent) {
  const ac = device === "空调";
  const id = ac ? env.HA_AC_ENTITY : env.HA_FLOOR_ENTITY;
  if (!id || !/^(climate|switch)\.[a-z0-9_]+$/.test(id) || env.HA_AC_ENTITY === env.HA_FLOOR_ENTITY) {
    return device + "的设备编号未配置或有误";
  }
  if (!env.HA_URL || !env.HA_TOKEN) return "请先配置家庭助手地址和令牌";
  const base = new URL(env.HA_URL);
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password) {
    return "家庭助手地址有误";
  }
  const domain = id.split(".")[0];
  const signal = AbortSignal.timeout(8000);
  async function request(path: string, body?: object) {
    const res = await fetch(new URL("/api/" + path, base), {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + env.HA_TOKEN, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal,
    });
    if (!res.ok) throw new Error("HA HTTP " + res.status);
    return res.json();
  }

  const { state, attributes: attrs }: State = await request("states/" + id);
  if (!state || ["unknown", "unavailable"].includes(state)) return device + "当前不可用";
  if (domain === "climate" && ["status", "temperature"].includes(intent.action)) {
    if ((await request("config")).unit_system?.temperature !== "°C") return "请确认家庭助手使用摄氏度";
  }
  let service: string;
  let params: Record<string, string | number> = {};
  let description: string;
  switch (intent.action) {
    case "status": {
      const label = Object.keys(modes).find(key => modes[key] === state);
      const status = state === "off" ? "已关闭" : label ? "处于" + label + "模式" : "已开启";
      return device + status +
        (Number.isFinite(attrs.current_temperature) ? "，当前" + attrs.current_temperature + "度" : "") +
        (Number.isFinite(attrs.temperature) ? "，设定" + attrs.temperature + "度" : "");
    }
    case "on":
    case "off":
      service = "turn_" + intent.action;
      description = (intent.action === "on" ? "打开" : "关闭") + device;
      break;
    case "mode": {
      const mode = modes[intent.mode];
      if (domain !== "climate" || (!ac && mode !== "heat") ||
          !attrs.hvac_modes?.includes(mode)) return device + "不支持这个模式";
      service = "set_hvac_mode";
      params = { hvac_mode: mode };
      description = device + "切换到" + intent.mode;
      break;
    }
    case "temperature": {
      if (domain !== "climate" || !("temperature" in attrs)) return device + "不支持单独调温";
      const min = Math.max(ac ? 16 : 5, attrs.min_temp ?? -Infinity);
      const max = Math.min(ac ? 30 : 28, attrs.max_temp ?? Infinity);
      const step = attrs.target_temp_step ?? 1;
      const n = intent.value;
      if (!(min <= max && step > 0)) return "请检查设备温度范围";
      if (!(n >= min && n <= max)) return device + "允许设置" + min + "到" + max + "度";
      const steps = (n - (attrs.min_temp ?? min)) / step;
      if (Math.abs(steps - Math.round(steps)) > 0.0001) return "请按" + step + "度的间隔调节";
      service = "set_temperature";
      params = { temperature: n };
      description = device + "设为" + n + "度";
      break;
    }
  }
  if (env.HA_DRY_RUN !== "false") return "仅预演，未执行。" + description;
  await request("services/" + domain + "/" + service, { entity_id: id, ...params });
  return "已发送指令，" + description;
}

export function homeCommand(env: NodeJS.ProcessEnv = process.env): SpeakerCommand | undefined {
  if (!env.HA_AC_ENTITY && !env.HA_FLOOR_ENTITY) return;
  const clean = (text: string) => text.replace(/[\s，,。！!]+/g, "").replace(/^小爱同学/, "");
  const names = [
    ["空调", "美的空调"], ["空调", "空调"],
    ["地暖", "涂鸦地暖"], ["地暖", "地暖"],
  ] as const;
  let queue = Promise.resolve();
  return {
    match: ({ text }) => {
      const s = clean(text);
      if (names.some(([, name]) => parse(s, name))) return true;
      return /空调|地暖/.test(s) &&
        /开|关|调到|调成|调至|设置|设为|设到|切换|度|状态|制冷|制热|除湿|送风|自动|启动|温度|调\d/.test(s) &&
        !/^(?:请问|为什么|怎么|如何)|合适|原理|省电|建议/.test(s);
    },
    run: ({ text, timestamp }) => {
      const task = queue.then(async () => {
        const s = clean(text);
        for (const [device, name] of names) {
          const intent = parse(s, name);
          if (!intent) continue;
          if (!(Math.abs(Date.now() - timestamp) <= 30000)) return { text: "指令已过期，请重说" };
          try {
            return { text: await control(env, device, intent) };
          } catch {
            return { text: "无法确认" + device + "的状态，请在家庭助手中检查" };
          }
        }
        return { text: "未执行，请一次说一条指令，比如请把空调调到二十六度" };
      });
      queue = task.then(() => undefined, () => undefined);
      return task;
    },
  };
}
