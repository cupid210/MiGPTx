// 只引用环境变量，不在文件中填写真实密码。
export default {
  bot: { name: "小助理", profile: "用简短、适合朗读的中文回答。你不能操作设备，不要声称已经执行了操作。" },
  master: { name: "主人", profile: "喜欢简明的回答。" },
  speaker: {
    userId: process.env.MI_USER,
    password: process.env.MI_PASS,
    did: process.env.MI_DID,
    ttsCommand: [7, 3],
    wakeUpCommand: [7, 1],
    playingCommand: [3, 1, 1],
    streamResponse: false,
    callAIKeywords: ["请", "你", "小助理"],
    wakeUpKeywords: ["召唤小助理"],
    onAIAsking: [],
    onAIReplied: [],
    debug: false,
  },
};
