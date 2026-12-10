# Roam Copilot

[![Watch the video](https://github.com/qcrao/copilot/blob/main/assets/demo-cover.png?raw=true)](https://youtu.be/SaAvypfKgUo)
👆 [Click to watch the demo video](https://youtu.be/SaAvypfKgUo)

🚀 **Transform your Roam Research experience with AI-powered insights**

Roam Copilot brings the power of advanced AI directly into your Roam workspace. Get instant, context-aware assistance for brainstorming, analysis, and idea connections without ever leaving your graph.

✨ **Key Highlights:**

- 🧠 **Context-Aware Intelligence** - Automatically understands your current page content
- 🏠 **Privacy-First with Local AI** - Full support for local models via Ollama
- ⚡ **Multi-Provider Support** - OpenAI, Anthropic, Google Gemini, xAI Grok, DeepSeek, Groq, Ollama, and any OpenAI-compatible endpoint
- 🎯 **User-friendly Interface** - Resizable window on the right side of your main workspace

![](https://github.com/qcrao/copilot/blob/main/assets/hero.png?raw=true)

## ✨ What Makes Roam Copilot Special

### 🎯 **Smart Context Understanding**

- Automatically reads your current page content
- Uses visible blocks, including sidebar notes, as conversation context
- No manual copy-pasting required

### 🏠 **Privacy & Control**

- **Local AI Models** - Run powerful models privately via Ollama. Your data stays where you want it
- **Multiple Providers** - OpenAI, Anthropic, Gemini, Grok, DeepSeek, Groq, or custom OpenAI-compatible endpoints

### 💬 **Intuitive Chat Experience**

- **User-friendly Interface** - Draggable, resizable, and minimizable
- **Conversation History** - Never lose your AI conversations
- **Skills** - One-click workflows, built in or written by you
- **Command Palette** - Keyboard shortcuts for power users
- **Smart Input Features** - @ to search pages, drag & drop blocks, / to run a skill

### ⚡ **Skills**

- **Built-in skills** - Meeting notes, Plan next actions, Find connections, Reflect, Brainstorm, Research questions. They search your graph and can propose blocks to write back, which you review before anything changes
- **Your own skills** - A skill is just a Roam page under `Copilot/Skills/`: write what you want done, run it from the home screen or with `/`
- **Customize a built-in** - Copy it to an editable page and change it in Roam
- **Run a skill on a block** - Right-click a bullet → Extensions → "Copilot: Run skill…" and pick a skill; the block is what the skill works on
- **Coming from custom templates?** They turn into skill pages in one click; the old templates are hidden, not deleted

## 🚀 Quick Start

### Installation from Roam Depot

1. **Install from Roam Depot** - Search for "Roam Copilot" in your Roam Research extensions
2. **Configure Your AI Provider** - Add an API key for any supported provider in settings (or point it at a local Ollama)
3. **Start Chatting** - Click the lightbulb icon in the bottom-right corner

### Prerequisites

- [Roam Research](https://roamresearch.com/) account
- API key from your preferred AI provider (or [Ollama](https://ollama.ai/) for local models)

### Using Local Models (Ollama)

To use Roam Copilot with a local Ollama instance, you must configure Ollama to accept requests from Roam Research. This is a critical security step required by Ollama. Here is a detailed guide to get it working:

**1. Check if Ollama is Running**

Open your terminal and run the following command. You should see a response from the Ollama server.

```bash
curl http://localhost:11434/
```

**2. List Your Installed Models**

Verify which models you have available locally.

```bash
ollama list
# or via the API
curl http://localhost:11434/api/tags
```

**3. Set the Allowed Origin for Roam Research**

This is the most important step. You need to tell Ollama to accept connections from `https://roamresearch.com`.

#### One-Click Setup Script (Recommended)

We provide scripts that automatically set up, test, and clean up CORS configuration. You can either download them from the repository or use our hosted versions:

**Download and run the setup script:**

```bash
# Option 1: Download from public URL
curl -fsSL https://public.qcrao.com/rr-copilot/setup_ollama_cors.sh | bash
```

This script will:

- Add the environment variable to your shell configuration file (`.zshrc`, `.bash_profile`, etc.)
- Create a persistent launchd configuration on macOS
- Restart Ollama automatically
- Verify the CORS configuration

**To test if CORS is working correctly:**

```bash
# Download and run the test script
curl -fsSL https://public.qcrao.com/rr-copilot/test_ollama_cors.sh | bash
```

**To remove the CORS configuration later:**

```bash
# Download and run the cleanup script
curl -fsSL https://public.qcrao.com/rr-copilot/cleanup_ollama_cors.sh | bash
```

## 💬 How to Use

### Getting Started

- **💡 Click the lightbulb icon** in the bottom-right corner, or
- **⌨️ Use Command Palette** (`Cmd+P` / `Ctrl+P`) → Search "Roam Copilot"

### Chat Interface

- **🔄 Auto-Context** - Your current page content is automatically included
- **📚 Chat History** - Search titles and message text, and clean up in bulk (pick conversations, or everything not updated in 30 or 90 days)
- **➕ New Conversations** - Start fresh chats anytime
- **🔽 Minimize/Expand** - Keep it out of the way when not needed

### Settings

You can configure the AI models and other settings from the settings panel.

![](https://github.com/qcrao/copilot/blob/main/assets/settings.png?raw=true)

## Contributing

Contributions are welcome! Please feel free to submit a pull request or open an issue.

## License

This project is licensed under the [MIT License](LICENSE).
