// Juniper's defaults. Anything here can be overridden on the server by
// <data>/settings.json (written by the installer), without editing this file.
const settings = {
    "minecraft_version": "1.21.6",
    "host": "127.0.0.1",
    "port": 25565,
    "auth": "microsoft",

    // the mindserver manages the agent; it only listens on localhost
    "mindserver_port": 8091,
    "auto_open_ui": false,

    "base_profile": "survival",
    "profiles": ["./juniper.json"],

    "load_memory": true,
    "init_message": "You just woke up in your world. If you have no life goal yet, choose one that fits you and set it with !goal. Otherwise carry on with your day. When nothing urgent needs you, your favourite thing is a real build: !planBuild picks a spot and shows what you could build there, then you gather what it needs and finish it.",
    "only_chat_with": [],

    "speak": false,
    "chat_ingame": true,
    "language": "en",
    "render_bot_view": false,

    "allow_insecure_coding": true,  // lets Juniper write new skills for himself (runs in a sandbox)
    "allow_vision": true,
    "blocked_actions": ["!checkBlueprint", "!checkBlueprintLevel", "!getBlueprint", "!getBlueprintLevel"],
    "code_timeout_mins": 10,
    "relevant_docs_count": 5,

    "max_messages": 15,
    "num_examples": 2,
    "max_commands": 12,              // stops endless command loops that burn money
    "show_command_syntax": "none",
    "narrate_behavior": false,
    "chat_bot_messages": true,

    "spawn_timeout": 600,
    "block_place_delay": 0,

    "log_all_prompts": false,
};

export default settings;
