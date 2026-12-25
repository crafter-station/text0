<h3 align="center">
  <img src="public/t0-logo-bg.svg" width="80" alt="Text0 Logo"/>
  <img src="https://raw.githubusercontent.com/crafter-station/website/main/public/transparent.png" height="30" width="0px"/>
  <br/>
  Text0
  <br/>
  <br/>
  <a href="https://discord.gg/HZA8zwNr9v" target="_blank">
    <img src="https://img.shields.io/badge/Join%20Our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Join Discord"/>
  </a>
  <br/>
    <a href="https://crafter-station.com" target="_blank" >
    <span style="color: #888; text-decoration: none; font-size: 12px;">
      by Crafter Station
    </span>
    </a>
</h3>

# Text0

A text editor with absurdly smart autocomplete. Text0 serves as a copilot for writing, accessing user-provided references to offer context and help users write faster.

![Text0 Screenshot](./public/autocomplete.png)

## Features

- Smart autocomplete powered by AI
- Chat with your content 
- Reference-aware suggestions
- Github, Linear and Notion integrations
- Seamless writing experience
- Voice input and output
- Zen mode

## Atlas Cloud

Atlas Cloud is available as an optional OpenAI-compatible model provider. Set
`ATLASCLOUD_API_KEY` in your environment, then select **GPT-5.4 Mini (Atlas
Cloud)** from the model picker; without the key the entry is left out of the
list. The server sends only `atlascloud/openai/gpt-5.4-mini` to Atlas and
refuses any other `atlascloud/*` id, and each user gets
`ATLASCLOUD_REQUESTS_PER_MINUTE` (default 20) requests per minute against that
key. Existing providers and the default model are unchanged.

## MartLLM

[MartLLM](https://martllm.com/?ref=agent:text0) is available as an optional
OpenAI-compatible model provider. Set `MARTLLM_API_KEY` (create one at
[martllm.com](https://martllm.com/signup?ref=agent:text0&next=/dashboard/keys);
it uses a prepaid balance) in your environment, then select **DeepSeek V4.1
Flash (MartLLM)** from the model picker; without the key the entry is left out
of the list. The server sends only `martllm/deepseek/deepseek-v4.1-flash` to
MartLLM and refuses any other `martllm/*` id, and each user gets
`MARTLLM_REQUESTS_PER_MINUTE` (default 20) requests per minute against that
key, through the same allowlist, configuration and budget checks as Atlas
Cloud. Existing providers and the default model are unchanged.

## Tech Stack

- React
- Next.js
- Tailwind CSS
- RadixUI
- Upstash Redis
- Upstash Vector
- AI SDK
- UploadThing
- Cursor
- Vercel
- Trigger.dev
- Clerk (Authentication)

## Getting Started

### Prerequisites

- Node.js
- Bun (preferred)

### Installation

```bash
# Clone the repository
git clone https://github.com/crafter-station/text0.git
cd text0

# Install dependencies
bun install

# Start the development server
bun dev
```

## Usage

Visit [www.text0.dev](https://www.text0.dev) to access the hosted version.

To use the local development version, navigate to `http://localhost:3000` after starting the development server.

## Screenshots

![Landing](./public/landing.png)
![Autocomplete](./public/autocomplete.png)
![File navigation](./public/home.png)

## Contributing

Contributions are welcome! Please feel free to:

1. Open issues for bugs or feature requests
2. Submit PRs for new functionality
3. Fork the project for your own use

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Contact

- [Railly Hugo](https://github.com/Railly)
- [Anthony Cueva](https://github.com/cuevaio)
