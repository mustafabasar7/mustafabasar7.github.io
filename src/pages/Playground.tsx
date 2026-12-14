import { LangGraph, MCP, Nvidia } from '@lobehub/icons';
import {
	KeyMinimalisticSquare2BoldDuotoneIcon,
	SendSquareBoldDuotoneIcon,
	ShieldWarningBoldDuotoneIcon,
	UserCircleBoldDuotoneIcon
} from '@solar-icons/react';
import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
	Bot,
	Braces,
	ChevronDown,
	Clock3,
	GitBranch,
	Hash,
	KeyRound,
	Loader2,
	TextCursorInput,
	User
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { PLAYGROUND_PRESETS } from '@/api/browserGateway';
import { sendChatCompletion, sendMcpJsonRpc } from '@/api/playgroundApi';
import { notifyTourAction } from '@/tour';
import { MarkdownContent } from '@/components/MarkdownContent';
import { claudeSubscriptionWarning } from '@/claudeSubscription';
import {
	Dropdown,
	Field,
	FieldGroup,
	JsonBlock,
	PageHeader,
	Panel,
	StatusBanner
} from '@/components/Primitives';
import { ProviderIcon } from '@/components/ProviderIcon';
import { WildcardModelSelector } from '@/components/WildcardModelSelector';
import { providerLabel } from '@/config';
import { corsNeedsUpdate, currentOrigin, playgroundCorsPolicy, waitForLlmCors } from '@/cors';
import { hasKeyValue, keyLabel } from '@/credentialDisplay';
import { llmPlaygroundEndpoint, mcpPlaygroundEndpoint } from '@/gatewayUrls';
import {
	useLlmConfigData,
	useMcpConfigData,
	useStoredStringState,
	useUpsertPolicyResource
} from '@/hooks';
import { extractMcpTools, initializeMcpSession, type McpTool, nextRpcId } from '@/mcp';
import { modelLabel, modelMatchHeaders, modelOptionValue, modelSubtitle } from '@/modelLabel';
import {
	isWildcardModelName,
	modelProviderLabel,
	resolveModelName,
	wildcardMatchesModel
} from '@/modelResolution';
import type { CorsPolicy, LlmModel, LlmProvider, ProviderName } from '@/types';

type ChatMessage = {
	role: 'system' | 'user' | 'assistant' | 'tool';
	content: string;
	tool_call_id?: string;
	name?: string;
	tool_calls?: ToolCall[];
	arguments?: unknown;
	meta?: MessageMeta;
	raw?: unknown;
};

type MessageMeta = {
	status?: string;
	model?: string;
	provider?: string;
	latencyMs?: number;
	inputTokens?: number;
	outputTokens?: number;
	totalTokens?: number;
	cost?: number;
};

type PlaygroundTool = McpTool & {
	functionName: string;
};

type ToolCall = {
	id: string;
	type?: string;
	function?: {
		name?: string;
		arguments?: string;
	};
};

type ToolExecution = {
	call: ToolCall;
	tool?: PlaygroundTool;
	arguments: unknown;
	result: unknown;
};

type RunStep = {
	label: string;
	state: 'pending' | 'active' | 'done' | 'error';
};

type RequestModelOption = { kind: 'model'; config: LlmModel } | { kind: 'virtual' };

const storageKeys = {
	model: 'playgroundModel',
	specificModel: 'playgroundSpecificModel',
	apiKeyMode: 'playgroundApiKeyMode',
	selectedKey: 'playgroundSelectedKeyRef'
};

const legacySecretStorageKeys = [
	'playgroundSelectedKey',
	'playgroundSystemMessage',
	'playgroundPrompt',
	'playgroundMcpEnabled'
];

export function PlaygroundPage() {
	const {
		config,
		hybrid,
		filePolicies,
		policies,
		models,
		virtualModels,
		providers,
		apiKeys,
		isLoading: configDataLoading,
		error: configDataError
	} = useLlmConfigData();
	const mcpData = useMcpConfigData();
	const upsertPolicy = useUpsertPolicyResource();
	const modelOptions = useMemo(
		() => [
			...models.map((item, index) => ({
				kind: 'model' as const,
				name: item.name,
				value: modelOptionValue(models, index),
				description: modelSubtitle(item) || undefined,
				icon: <ProviderIcon provider={modelProviderLabel(item, providers) as ProviderName} />,
				searchText: `${item.name} ${modelProviderLabel(item, providers)} ${providerLabel(item.provider)}`,
				config: item
			})),
			...virtualModels.map(item => ({
				kind: 'virtual' as const,
				name: item.name,
				value: item.name,
				description: 'Virtual model',
				icon: <GitBranch size={16} />,
				searchText: `${item.name} virtual`,
				config: item
			}))
		],
		[models, providers, virtualModels]
	);
	const rawVirtualKeys = useMemo(() => apiKeys.filter(hasKeyValue), [apiKeys]);
	const [storedModel, setStoredModel] = useStoredStringState(storageKeys.model, '');
	const [model, setModel] = useState(() => queryModel() ?? storedModel);
	const llmEndpoint = llmPlaygroundEndpoint(config.data);
	const llmBaseUrl = llmEndpoint.baseUrl;
	const [specificModel, setSpecificModel] = useStoredStringState(storageKeys.specificModel, '');
	const [apiKeyMode, setApiKeyMode] = useState<'saved' | 'raw'>(() => storedApiKeyMode());
	const [selectedKeyRef, setSelectedKeyRef] = useStoredStringState(storageKeys.selectedKey, '');
	const [apiKey, setApiKey] = useState('');
	const [system, setSystem] = useState(
		'You are the interactive AI Control Panel assistant for Mustafa Başar (Enterprise AI Solutions Engineer, GitHub: github.com/mustafabasar7, LinkedIn: linkedin.com/in/mustafa-basar, Email: basarmustafa7@gmail.com). Explain A2A agent delegation, MCP tool execution, deterministic PII/Prompt-Injection guardrails, and SLM vs. Frontier cost routing clearly and concisely.'
	);
	const [systemOpen, setSystemOpen] = useState(false);
	const [prompt, setPrompt] = useState<string>(PLAYGROUND_PRESETS[0].prompt);
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [runSteps, setRunSteps] = useState<RunStep[]>([]);
	const mcpEndpoint = mcpPlaygroundEndpoint(mcpData.data);
	const derivedMcpBaseUrl = mcpEndpoint.baseUrl;
	const [mcpEnabled, setMcpEnabled] = useState(true);
	const [mcpSessionId, setMcpSessionId] = useState('');
	const [mcpTools, setMcpTools] = useState<PlaygroundTool[]>([]);
	const mcpServerCount = mcpData.data?.mcp?.targets?.length ?? 0;

	useEffect(() => {
		for (const key of legacySecretStorageKeys) localStorage.removeItem(key);
	}, []);

	const [autoSend, setAutoSend] = useState(false);

	useEffect(() => {
		const onRun = (event: Event) => {
			const id = (event as CustomEvent<string>).detail;
			const preset = PLAYGROUND_PRESETS.find(item => item.id === id);
			if (!preset) return;
			setPrompt(preset.prompt);
			setMcpEnabled(preset.enableMcp);
			setAutoSend(true);
		};
		window.addEventListener('mb-run-preset', onRun);
		return () => window.removeEventListener('mb-run-preset', onRun);
	}, []);

	const savedModelExists = modelOptions.some(item => item.value === model);
	const selectedModel = (savedModelExists ? model : '') || modelOptions[0]?.value || '';
	const selectedModelOption = modelOptions.find(item => item.value === selectedModel);
	const selectedModelConfig =
		selectedModelOption?.kind === 'model' ? selectedModelOption.config : undefined;
	const displayRequestModel = playgroundRequestModel(
		selectedModelOption,
		selectedModel,
		specificModel,
		providers
	);
	const selectedCatalogProvider = selectedModelConfig
		? modelProviderLabel(selectedModelConfig, providers)
		: null;
	const selectedKeyOptionRef = rawVirtualKeys.some(
		(item, index) => virtualKeyStorageRef(item, index) === selectedKeyRef
	)
		? selectedKeyRef
		: rawVirtualKeys[0]
			? virtualKeyStorageRef(rawVirtualKeys[0], 0)
			: '';
	const savedKey =
		rawVirtualKeys.find((item, index) => virtualKeyStorageRef(item, index) === selectedKeyOptionRef)
			?.key ??
		rawVirtualKeys[0]?.key ??
		'';
	const selectedKeyValue = apiKeyMode === 'saved' && rawVirtualKeys.length > 0 ? savedKey : apiKey;
	const llmCors = policies.cors as CorsPolicy | null | undefined;
	const applyCors = useMutation({
		mutationFn: async () => {
			await upsertPolicy.mutateAsync({
				kind: 'llm.policy',
				id: 'cors',
				value: playgroundCorsPolicy(llmCors, 'llm')
			});
			await waitForLlmCors(llmBaseUrl);
		}
	});
	const fileCorsOwned = Object.hasOwn(filePolicies, 'cors');
	const fileMcpCorsOwned = Boolean(
		mcpData.rawConfig.data?.mcp?.policies &&
			Object.hasOwn(mcpData.rawConfig.data.mcp.policies, 'cors')
	);
	const needsCors =
		applyCors.isPending ||
		applyCors.isError ||
		(!configDataLoading && !configDataError && config.data && !llmEndpoint.sameOrigin
			? corsNeedsUpdate(llmCors, 'llm')
			: false);
	const needsMcpCors =
		mcpEnabled && mcpData.data && !mcpEndpoint.sameOrigin
			? corsNeedsUpdate(mcpData.data.mcp?.policies?.cors, 'mcp')
			: false;
	const sendBlockers = sendReadinessBlockers({
		loading,
		displayRequestModel,
		prompt,
		modelOptionsCount: modelOptions.length,
		selectedKeyValue,
		apiKeyMode,
		virtualKeysCount: rawVirtualKeys.length
	});
	if (applyCors.isPending || applyCors.isError)
		sendBlockers.push('Waiting for the LLM CORS policy.');
	const corsSaving = upsertPolicy.isPending || applyCors.isPending;
	const corsSaveError = applyCors.error?.message ?? upsertPolicy.error?.message ?? null;

	function applyLlmCors() {
		applyCors.mutate();
	}

	function applyMcpCors() {
		upsertPolicy.mutate({
			kind: 'mcp.policy',
			id: 'cors',
			value: playgroundCorsPolicy(mcpData.data?.mcp?.policies?.cors, 'mcp')
		});
	}

	useEffect(() => {
		if (modelOptions.length > 0 && model && !savedModelExists) setModel('');
	}, [model, modelOptions, savedModelExists]);

	useEffect(() => {
		setStoredModel(model);
	}, [model, setStoredModel]);

	useEffect(() => {
		if (
			rawVirtualKeys[0]?.key &&
			!rawVirtualKeys.some((item, index) => virtualKeyStorageRef(item, index) === selectedKeyRef)
		) {
			setSelectedKeyRef(virtualKeyStorageRef(rawVirtualKeys[0], 0));
		}
	}, [selectedKeyRef, setSelectedKeyRef, rawVirtualKeys]);

	useEffect(() => {
		localStorage.setItem(storageKeys.apiKeyMode, apiKeyMode);
	}, [apiKeyMode]);

	useEffect(() => {
		if (mcpServerCount === 0 && mcpEnabled) setMcpEnabled(false);
	}, [mcpEnabled, mcpServerCount]);

	async function loadMcpTools(bearerToken: string) {
		let sessionId = await initializeMcpSession(
			derivedMcpBaseUrl,
			'agentgateway-ui-llm-playground',
			mcpSessionId,
			bearerToken
		);
		setMcpSessionId(sessionId);
		const response = await sendMcpJsonRpc({
			baseUrl: derivedMcpBaseUrl,
			sessionId,
			bearerToken,
			body: {
				jsonrpc: '2.0',
				id: nextRpcId(),
				method: 'tools/list',
				params: {}
			}
		});
		if (response.sessionId) {
			sessionId = response.sessionId;
			setMcpSessionId(response.sessionId);
		}
		const tools = extractMcpTools(response.body).map(tool => ({
			...tool,
			functionName: toFunctionName(tool.name)
		}));
		setMcpTools(tools);
		return { tools, sessionId };
	}

	async function streamAssistantReply(args: {
		fullText: string;
		meta: MessageMeta;
		raw: unknown;
		prependUserMessage?: ChatMessage;
	}) {
		const { fullText, meta, raw, prependUserMessage } = args;
		const totalLen = fullText.length;
		const stepChars = Math.max(12, Math.ceil(totalLen / 34));
		let cursor = Math.min(totalLen, stepChars);

		setMessages(current => [
			...current,
			...(prependUserMessage ? [prependUserMessage] : []),
			{
				role: 'assistant',
				content: `${fullText.slice(0, cursor)}${cursor < totalLen ? ' ▍' : ''}`,
				meta,
				raw
			}
		]);

		while (cursor < totalLen) {
			await new Promise(resolve => window.setTimeout(resolve, 18));
			cursor = Math.min(totalLen, cursor + stepChars);
			const nextSlice = `${fullText.slice(0, cursor)}${cursor < totalLen ? ' ▍' : ''}`;
			setMessages(current => {
				if (current.length === 0) return current;
				const updated = [...current];
				const lastIdx = updated.length - 1;
				updated[lastIdx] = {
					...updated[lastIdx],
					content: nextSlice
				};
				return updated;
			});
		}
	}

	useEffect(() => {
		if (!autoSend || loading || sendBlockers.length > 0) return;
		setAutoSend(false);
		window.setTimeout(() => document.getElementById('tour-chat-area')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
		void send();
	});

	async function send() {
		const userMessage = prompt.trim();
		if (!userMessage) return;
		const userChatMessage: ChatMessage = { role: 'user', content: userMessage };
		const outboundMessages: ChatMessage[] = [
			...(system.trim() ? [{ role: 'system' as const, content: system.trim() }] : []),
			...messages,
			userChatMessage
		];
		const wantsProtocolTools =
			mcpServerCount > 0 &&
			/\b(a2a|delegate|subagent|agentcard|factcheck|researchagent|mcp|search_media_archive|media archive)\b/i.test(
				userMessage
			);
		const effectiveMcpEnabled = mcpEnabled || wantsProtocolTools;
		if (wantsProtocolTools && !mcpEnabled) {
			setMcpEnabled(true);
		}
		setLoading(true);
		setError(null);
		setRunSteps([
			{ label: 'Preparing request', state: 'active' },
			{ label: 'Sending chat completion', state: 'pending' },
			{ label: 'Waiting for model response', state: 'pending' }
		]);
		try {
			const requestModel = playgroundRequestModel(
				selectedModelOption,
				selectedModel,
				specificModel,
				providers
			);
			let availableMcpTools = mcpTools;
			let activeMcpSessionId = mcpSessionId;
			if (effectiveMcpEnabled && mcpTools.length === 0) {
				setRunSteps([
					{ label: 'Preparing request', state: 'done' },
					{ label: 'Initializing MCP tools', state: 'active' },
					{ label: 'Sending chat completion', state: 'pending' },
					{ label: 'Waiting for model response', state: 'pending' }
				]);
				const loaded = await loadMcpTools(selectedKeyValue);
				availableMcpTools = loaded.tools;
				activeMcpSessionId = loaded.sessionId;
				if (availableMcpTools.length === 0) {
					throw new Error('No MCP tools are available from the MCP gateway.');
				}
			}
			const tools =
				effectiveMcpEnabled && availableMcpTools.length > 0
					? availableMcpTools.map(toolToOpenAiFunction)
					: undefined;
			setRunSteps([
				{ label: 'Preparing request', state: 'done' },
				...(effectiveMcpEnabled
					? [{ label: 'Initializing MCP tools', state: 'done' as const }]
					: []),
				{ label: 'Sending chat completion', state: 'active' },
				{ label: 'Waiting for model response', state: 'pending' }
			]);
			const started = performance.now();
			const response = await sendChatCompletion({
				baseUrl: llmBaseUrl,
				model: requestModel,
				apiKey: selectedKeyValue,
				messages: toOpenAiMessages(outboundMessages),
				tools,
				headers: selectedModelConfig && modelMatchHeaders(selectedModelConfig)
			});
			const firstLatencyMs = Math.round(performance.now() - started);
			setRunSteps([
				{ label: 'Preparing request', state: 'done' },
				...(effectiveMcpEnabled
					? [{ label: 'Initializing MCP tools', state: 'done' as const }]
					: []),
				{ label: 'Sending chat completion', state: 'done' },
				{ label: 'Waiting for model response', state: 'done' }
			]);
			const toolCalls = extractToolCalls(response);
			if (effectiveMcpEnabled && toolCalls.length > 0) {
				const assistantMessage: ChatMessage = {
					role: 'assistant',
					content: assistantContent(response),
					tool_calls: toolCalls,
					meta: responseMeta(
						response,
						requestModel,
						selectedCatalogProvider ?? undefined,
						firstLatencyMs
					),
					raw: response
				};
				setMessages(current => [...current, userChatMessage, assistantMessage]);
				setPrompt('');
				setRunSteps([
					{ label: 'Preparing request', state: 'done' },
					{ label: 'Initializing MCP tools', state: 'done' },
					{ label: 'Sending chat completion', state: 'done' },
					{
						label: `Calling ${toolCalls.length} MCP ${toolCalls.length === 1 ? 'tool' : 'tools'}`,
						state: 'active'
					},
					{ label: 'Sending tool results', state: 'pending' },
					{ label: 'Waiting for final response', state: 'pending' }
				]);
				const executions = await executeToolCalls(
					toolCalls,
					availableMcpTools,
					derivedMcpBaseUrl,
					activeMcpSessionId,
					selectedKeyValue,
					setMcpSessionId
				);
				const toolMessages: ChatMessage[] = executions.map(execution => ({
					role: 'tool',
					tool_call_id: execution.call.id,
					name: execution.tool?.functionName ?? execution.call.function?.name,
					content: toolResultText(execution.result),
					arguments: execution.arguments,
					raw: execution.result
				}));
				setMessages(current => [...current, ...toolMessages]);
				const followUpMessages = [...outboundMessages, assistantMessage, ...toolMessages];
				setRunSteps([
					{ label: 'Preparing request', state: 'done' },
					{ label: 'Initializing MCP tools', state: 'done' },
					{ label: 'Sending chat completion', state: 'done' },
					{
						label: `Calling ${toolCalls.length} MCP ${toolCalls.length === 1 ? 'tool' : 'tools'}`,
						state: 'done'
					},
					{ label: 'Sending tool results', state: 'active' },
					{ label: 'Waiting for final response', state: 'pending' }
				]);
				const finalStarted = performance.now();
				const finalResponse = await sendChatCompletion({
					baseUrl: llmBaseUrl,
					model: requestModel,
					apiKey: selectedKeyValue,
					messages: toOpenAiMessages(followUpMessages),
					tools,
					headers: selectedModelConfig && modelMatchHeaders(selectedModelConfig)
				});
				const finalLatencyMs = Math.round(performance.now() - finalStarted);
				setRunSteps([
					{ label: 'Preparing request', state: 'done' },
					{ label: 'Initializing MCP tools', state: 'done' },
					{ label: 'Sending chat completion', state: 'done' },
					{
						label: `Calling ${toolCalls.length} MCP ${toolCalls.length === 1 ? 'tool' : 'tools'}`,
						state: 'done'
					},
					{ label: 'Sending tool results', state: 'done' },
					{ label: 'Waiting for final response', state: 'done' }
				]);
				await streamAssistantReply({
					fullText: assistantText(finalResponse),
					meta: responseMeta(
						finalResponse,
						requestModel,
						selectedCatalogProvider ?? undefined,
						finalLatencyMs
					),
					raw: finalResponse
				});
			} else {
				setPrompt('');
				await streamAssistantReply({
					fullText: assistantText(response),
					meta: responseMeta(
						response,
						requestModel,
						selectedCatalogProvider ?? undefined,
						firstLatencyMs
					),
					raw: response,
					prependUserMessage: userChatMessage
				});
			}
		} catch (err) {
			setRunSteps(current =>
				current.map(step => (step.state === 'active' ? { ...step, state: 'error' } : step))
			);
			setError(err instanceof Error ? err.message : 'Request failed');
		} finally {
			setLoading(false);
			notifyTourAction('response-received');
		}
	}

	return (
		<div className="page-stack">
			<PageHeader title="Live Agent Arena" description="Test A2A delegation, MCP tools, Guardrail shields, and NVIDIA NIM routing." />
			<div id="tour-welcome-banner">
				<StatusBanner
					state="info"
					title="Interactive AI Control Panel — Chat With a Real LLM, Free to Use!"
				>
					Ask anything about <strong>Mustafa Başar&apos;s AI Engineering projects, architecture &amp; contact info</strong>, execute live <strong>A2A &amp; MCP tools</strong> across 6 connected servers, or try to break the <strong>PII &amp; Prompt-Injection Guardrails</strong>. Click a scenario chip below or type your own prompt!
				</StatusBanner>
			</div>
			{configDataLoading ? (
				<StatusBanner state="loading" title="Loading LLM configuration" />
			) : configDataError ? (
				<StatusBanner state="bad" title="Configuration API unavailable">
					{configDataError.message}
				</StatusBanner>
			) : null}
			{needsCors ? (
				<StatusBanner
					state="warn"
					title="Browser access is not allowed"
					action={
						hybrid && fileCorsOwned ? (
							<Link className="button" to="/llm/policies" hash="cors">
								Configure CORS
							</Link>
						) : (
							<button className="button" type="button" disabled={corsSaving} onClick={applyLlmCors}>
								Apply CORS
							</button>
						)
					}
				>
					Add {currentOrigin()} to the LLM CORS policy so this playground can call the gateway from
					the browser.
				</StatusBanner>
			) : null}
			{needsMcpCors ? (
				<StatusBanner
					state="warn"
					title="MCP browser access is not allowed"
					action={
						hybrid && fileMcpCorsOwned ? (
							<Link className="button" to="/mcp/policies" hash="cors">
								Configure CORS
							</Link>
						) : (
							<button className="button" type="button" disabled={corsSaving} onClick={applyMcpCors}>
								Apply MCP CORS
							</button>
						)
					}
				>
					Add {currentOrigin()} to the MCP CORS policy so the playground can list and call MCP tools
					from the browser.
				</StatusBanner>
			) : null}
			{!configDataLoading && !configDataError && modelOptions.length === 0 ? (
				<StatusBanner state="warn" title="No configured models">
					Create a model before testing chat traffic.
				</StatusBanner>
			) : null}
			{claudeSubscriptionWarning(selectedModelConfig, providers) ? (
				<StatusBanner state="warn" title="Claude subscription key detected">
					{claudeSubscriptionWarning(selectedModelConfig, providers)}
				</StatusBanner>
			) : null}
			{error ? (
				<StatusBanner state="bad" title="Playground request failed">
					{error}
				</StatusBanner>
			) : null}
			{corsSaveError ? (
				<StatusBanner state="bad" title="CORS update failed">
					{corsSaveError}
				</StatusBanner>
			) : null}
			<section className="playground-shell">
				<Panel className="playground-config-panel">
					<div className="section-heading">
						<h3>Configuration</h3>
					</div>
					<div className="playground-setup-bar">
						<div className="playground-control-row">
							<div id="tour-model-selector">
								<FieldGroup label="Model">
									<Dropdown
										ariaLabel="Model"
										value={selectedModel}
										placeholder="No models"
										searchable
										options={modelOptions.map(item => ({
											value: item.value,
											label: item.kind === 'model' ? modelLabel(item.config) : item.name,
											description: item.description,
											icon: item.icon,
											searchText: item.searchText
										}))}
										onChange={value => {
											setModel(value);
											setSpecificModel('');
										}}
									/>
								</FieldGroup>
							</div>
							{selectedModelConfig && isWildcardModelName(selectedModelConfig.name) ? (
								<Field
									label="Specific model"
									hint="Model uses a wildcard; specify the specific model."
								>
									{(id, hintId) => (
										<WildcardModelSelector
											id={id}
											ariaLabel="Specific model"
											aria-describedby={hintId}
											model={selectedModelConfig}
											value={specificModel}
											provider={selectedCatalogProvider}
											onChange={setSpecificModel}
										/>
									)}
								</Field>
							) : (
								<div aria-hidden="true" />
							)}
						</div>
						<div className="playground-control-row">
							<FieldGroup label="Virtual API key">
								<Dropdown
									ariaLabel="Virtual API key"
									value={
										apiKeyMode === 'saved' && rawVirtualKeys.length > 0
											? selectedKeyOptionRef
											: '__raw__'
									}
									options={[
										...rawVirtualKeys.map((item, index) => ({
											value: virtualKeyStorageRef(item, index),
											label: keyLabel(item),
											icon: <KeyRound size={16} />
										})),
										{
											value: '__raw__',
											label: 'Raw value',
											icon: <TextCursorInput size={16} />
										}
									]}
									onChange={next => {
										if (next === '__raw__') {
											setApiKeyMode('raw');
										} else {
											setApiKeyMode('saved');
											setSelectedKeyRef(next);
										}
									}}
								/>
							</FieldGroup>
							{apiKeyMode === 'raw' || rawVirtualKeys.length === 0 ? (
								<Field label="Raw API key">
									<input
										value={apiKey}
										type="text"
										className="masked-secret-input"
										autoComplete="off"
										autoCorrect="off"
										autoCapitalize="none"
										data-1p-ignore="true"
										data-lpignore="true"
										data-form-type="other"
										name="agw-playground-raw-api-key"
										spellCheck={false}
										onChange={event => setApiKey(event.target.value)}
										placeholder="Optional Bearer token"
									/>
								</Field>
							) : (
								<div aria-hidden="true" />
							)}
						</div>
						{mcpServerCount > 0 ? (
							<div className="playground-tool-cell" id="tour-mcp-toggle">
								<label className="config-option-row">
									<input
										type="checkbox"
										checked={mcpEnabled}
										onChange={event => {
											setMcpEnabled(event.target.checked);
											notifyTourAction('mcp-toggle');
										}}
									/>
									<span>
										<strong>
											Include MCP tools ({mcpServerCount}{' '}
											{mcpServerCount === 1 ? 'server' : 'servers'})
										</strong>
										<small>Let the model call tools exposed by the MCP gateway.</small>
									</span>
								</label>
							</div>
						) : null}
					</div>
					<details
						className="system-prompt-details"
						open={systemOpen}
						onToggle={event => setSystemOpen(event.currentTarget.open)}
					>
						<summary>
							<span>System prompt</span>
							<small>{system.trim() ? truncateOneLine(system, 96) : 'No system prompt'}</small>
							<ChevronDown size={16} />
						</summary>
						<Field label="System prompt">
							<textarea rows={4} value={system} onChange={event => setSystem(event.target.value)} />
						</Field>
					</details>
				</Panel>
				<Panel className="playground-chat-panel">
					<div id="tour-chat-area" style={{ display: 'grid', gap: '12px' }}>
						{runSteps.length ? <RunTimeline steps={runSteps} /> : null}
						{error ? (
							<StatusBanner state="bad" title="Guardrail / Request Alert">
								{error}
							</StatusBanner>
						) : null}
						<div className="mini-chat">
							{messages.length === 0 && !loading ? (
								<div className="chat-empty">No messages yet.</div>
							) : (
								messages.map((message, index) => (
									<ChatMessageView
										message={message}
										key={`${message.role}-${
											// biome-ignore lint/suspicious/noArrayIndexKey: Existing lint violation; remove this suppression when the underlying issue is fixed.
											index
										}`}
									/>
								))
							)}
							{loading ? (
								<div className="chat-message user pending">
									<div className="chat-avatar">
										<User size={16} />
									</div>
									<div className="chat-bubble">
										<Loader2 className="spin" size={15} />
										Sending
									</div>
								</div>
							) : null}
						</div>
					</div>
					<div
						id="tour-presets"
						className="button-row"
						style={{ flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}
					>
						{PLAYGROUND_PRESETS.map(preset => {
							const presetIcon =
								preset.id === 'a2a' ? (
									<LangGraph.Avatar size={18} shape="square" />
								) : preset.id === 'profile' ? (
									<UserCircleBoldDuotoneIcon
										size={18}
										secondaryOpacity={0.45}
										style={{ color: '#38bdf8' }}
									/>
								) : preset.id === 'mcp' ? (
									<MCP.Avatar size={18} shape="square" />
								) : preset.id === 'jailbreak' ? (
									<ShieldWarningBoldDuotoneIcon
										size={18}
										secondaryOpacity={0.45}
										style={{ color: '#f43f5e' }}
									/>
								) : preset.id === 'pii' ? (
									<KeyMinimalisticSquare2BoldDuotoneIcon
										size={18}
										secondaryOpacity={0.45}
										style={{ color: '#ec4899' }}
									/>
								) : (
									<Nvidia.Avatar size={18} shape="square" />
								);
							return (
								<button
									key={preset.id}
									id={`tour-preset-${preset.id}`}
									className={`button${preset.id === 'profile' ? ' button-recommended' : ''}`}
									type="button"
									onClick={() => {
										setPrompt(preset.prompt);
										setMcpEnabled(preset.enableMcp);
										notifyTourAction('preset');
									}}
								>
									{presetIcon}
									{preset.label}
								</button>
							);
						})}
					</div>
					<div id="tour-prompt-box">
						<Field label="User message">
							<textarea
								rows={6}
								value={prompt}
								onChange={event => setPrompt(event.target.value)}
								onKeyDown={event => {
									if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
										event.preventDefault();
										if (sendBlockers.length === 0) {
											notifyTourAction('send');
											void send();
										}
									}
								}}
								placeholder="Ask a test question..."
							/>
						</Field>
					</div>
					<div className="button-row" id="tour-send-row">
						<button
							id="tour-send-btn"
							className="button primary"
							type="button"
							disabled={sendBlockers.length > 0}
							onClick={() => {
								notifyTourAction('send');
								void send();
							}}
						>
							<SendSquareBoldDuotoneIcon size={17} secondaryOpacity={0.45} />
							Send
						</button>
						<button
							className="button"
							type="button"
							disabled={loading || messages.length === 0}
							onClick={() => {
								setMessages([]);
								setRunSteps([]);
								setPrompt('');
							}}
						>
							Clear
						</button>
					</div>
					{sendBlockers.length ? (
						<div className="playground-send-blockers">
							{sendBlockers.map(blocker => (
								<span key={blocker}>{blocker}</span>
							))}
						</div>
					) : null}
				</Panel>
			</section>
		</div>
	);
}

function storedApiKeyMode(): 'saved' | 'raw' {
	return localStorage.getItem(storageKeys.apiKeyMode) === 'raw' ? 'raw' : 'saved';
}

function virtualKeyStorageRef(key: { metadata?: unknown }, index: number) {
	const metadata =
		key.metadata && typeof key.metadata === 'object' && !Array.isArray(key.metadata)
			? (key.metadata as Record<string, unknown>)
			: {};
	const name =
		typeof metadata.name === 'string' && metadata.name.trim() ? metadata.name.trim() : '';
	return name ? `name:${name}` : `index:${index}`;
}

function queryModel() {
	return new URLSearchParams(window.location.search).get('model');
}

function playgroundRequestModel(
	option: RequestModelOption | undefined,
	selectedModel: string,
	specificModel: string,
	providers: LlmProvider[]
) {
	if (option?.kind === 'virtual') return selectedModel;
	if (option?.kind !== 'model') return resolveModelName(undefined, specificModel, providers);
	const normalized = normalizedSpecificModel(option.config, specificModel);
	if (isWildcardModelName(option.config.name) && !normalized) return '';
	return resolveModelName(option.config, normalized, providers);
}

function normalizedSpecificModel(model: LlmModel, specificModel: string) {
	if (!isWildcardModelName(model.name)) return specificModel;
	const trimmed = specificModel.trim();
	return wildcardMatchesModel(model.name, trimmed) ? trimmed : '';
}

function ChatMessageView(props: { message: ChatMessage }) {
	const message = props.message;
	const inspectValue = message.raw
		? { message: toOpenAiMessages([message])[0], raw: message.raw }
		: { message: toOpenAiMessages([message])[0] };

	if (message.role === 'assistant' && message.tool_calls?.length) {
		const call = message.tool_calls[0];
		const fnName = call?.function?.name || 'mcp_tool';
		const isA2a = fnName.includes('a2a');
		return (
			<details className="chat-protocol-step">
				<summary className="chat-protocol-summary">
					<span className="chat-protocol-icon">
						{isA2a ? (
							<LangGraph.Avatar size={16} shape="square" />
						) : (
							<MCP.Avatar size={16} shape="square" />
						)}
					</span>
					<span className="chat-protocol-badge">{isA2a ? 'A2A HANDOFF' : 'MCP DISPATCH'}</span>
					<code className="chat-protocol-fn">{fnName}()</code>
					<span className="chat-protocol-args">
						{summarizeValue(parseToolArguments(call?.function?.arguments))}
					</span>
					<span className="chat-protocol-inspect-hint">Payload ▾</span>
				</summary>
				<div className="chat-protocol-body">
					<JsonBlock value={inspectValue} />
				</div>
			</details>
		);
	}

	if (message.role === 'tool') {
		const fnName = message.name || 'mcp_tool';
		const isA2a = fnName.includes('a2a');
		return (
			<details className="chat-protocol-step result">
				<summary className="chat-protocol-summary">
					<span className="chat-protocol-icon">
						{isA2a ? (
							<LangGraph.Avatar size={16} shape="square" />
						) : (
							<MCP.Avatar size={16} shape="square" />
						)}
					</span>
					<span className="chat-protocol-badge ok">
						{isA2a ? 'A2A VERIFIED' : 'MCP RESULT'}
					</span>
					<code className="chat-protocol-fn">{fnName}</code>
					<span className="chat-protocol-args">{summarizeToolResult(message.content)}</span>
					<span className="chat-protocol-inspect-hint">Result JSON ▾</span>
				</summary>
				<div className="chat-protocol-body">
					<JsonBlock value={inspectValue} />
				</div>
			</details>
		);
	}

	const avatarNode =
		message.role === 'assistant' ? (
			<Nvidia.Avatar size={20} shape="square" />
		) : (
			<User size={17} />
		);

	return (
		<div className={`chat-message ${message.role}`}>
			<div className="chat-avatar">{avatarNode}</div>
			<div className="chat-bubble">
				{message.role === 'assistant' ? (
					<MarkdownContent content={message.content} />
				) : (
					message.content
				)}
				{message.meta ? <MessageMetaChips meta={message.meta} /> : null}
				<details className="message-inspector">
					<summary>Inspect</summary>
					<JsonBlock value={inspectValue} />
				</details>
			</div>
		</div>
	);
}

function MessageMetaChips(props: { meta: MessageMeta }) {
	const maybeChips: Array<{
		key: string;
		label: string;
		icon: ReactNode;
	} | null> = [
		props.meta.provider
			? { key: 'provider', label: props.meta.provider, icon: <Bot size={13} /> }
			: null,
		props.meta.status
			? { key: 'status', label: props.meta.status, icon: <Braces size={13} /> }
			: null,
		props.meta.model
			? { key: 'model', label: props.meta.model, icon: <GitBranch size={13} /> }
			: null,
		props.meta.latencyMs !== undefined
			? {
					key: 'latency',
					label: `${formatLatency(props.meta.latencyMs)}`,
					icon: <Clock3 size={13} />
				}
			: null,
		props.meta.totalTokens !== undefined
			? {
					key: 'tokens',
					label: formatTokenMeta(props.meta),
					icon: <Hash size={13} />
				}
			: null,
		props.meta.cost !== undefined
			? {
					key: 'cost',
					label: formatCost(props.meta.cost),
					icon: <Braces size={13} />
				}
			: null
	];
	const chips = maybeChips.filter((item): item is { key: string; label: string; icon: ReactNode } =>
		Boolean(item)
	);
	if (!chips.length) return null;
	return (
		<div className="message-meta-chips">
			{chips.map(chip => (
				<span className="message-meta-chip" key={chip.key}>
					{chip.icon}
					{chip.label}
				</span>
			))}
		</div>
	);
}

function RunTimeline(props: { steps: RunStep[] }) {
	return (
		<div className="playground-run-timeline">
			{props.steps.map((step, index) => (
				<div
					className={`run-step ${step.state}`}
					key={`${
						// biome-ignore lint/suspicious/noArrayIndexKey: Existing lint violation; remove this suppression when the underlying issue is fixed.
						index
					}-${step.label}`}
				>
					<span className="run-step-dot">
						{step.state === 'active' ? <Loader2 className="spin" size={12} /> : null}
					</span>
					<span>{step.label}</span>
				</div>
			))}
		</div>
	);
}

function assistantText(response: unknown) {
	return assistantContent(response) || JSON.stringify(response, null, 2);
}

function assistantContent(response: unknown) {
	if (response && typeof response === 'object') {
		const choices = (response as { choices?: unknown }).choices;
		if (Array.isArray(choices)) {
			const first = choices[0] as
				| {
						message?: { content?: unknown };
						delta?: { content?: unknown };
						text?: unknown;
				  }
				| undefined;
			const content = first?.message?.content ?? first?.delta?.content ?? first?.text;
			if (typeof content === 'string' && content.trim()) return content;
		}
	}
	return '';
}

function responseMeta(
	response: unknown,
	model: string,
	provider: string | undefined,
	latencyMs: number
): MessageMeta {
	const usage = extractUsage(response);
	const cost = extractCost(response);
	return {
		status: 'OK',
		model,
		provider,
		latencyMs,
		inputTokens: usage.inputTokens,
		outputTokens: usage.outputTokens,
		totalTokens: usage.totalTokens,
		cost
	};
}

function extractUsage(response: unknown) {
	if (!response || typeof response !== 'object') return {};
	const usage = (response as { usage?: unknown }).usage;
	if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return {};
	const record = usage as Record<string, unknown>;
	const inputTokens = numberValue(
		record.prompt_tokens ?? record.input_tokens ?? record.inputTokens
	);
	const outputTokens = numberValue(
		record.completion_tokens ?? record.output_tokens ?? record.outputTokens
	);
	const totalTokens =
		numberValue(record.total_tokens ?? record.totalTokens) ??
		addOptional(inputTokens, outputTokens);
	return { inputTokens, outputTokens, totalTokens };
}

function extractCost(response: unknown) {
	if (!response || typeof response !== 'object') return undefined;
	const direct = numberValue((response as { cost?: unknown }).cost);
	if (direct !== undefined) return direct;
	const usage = (response as { usage?: unknown }).usage;
	if (usage && typeof usage === 'object' && !Array.isArray(usage)) {
		return numberValue((usage as Record<string, unknown>).cost);
	}
	return undefined;
}

function toolToOpenAiFunction(tool: PlaygroundTool) {
	return {
		type: 'function',
		function: {
			name: tool.functionName,
			description: tool.description || `MCP tool ${tool.name}`,
			parameters: normalizeInputSchema(tool.inputSchema)
		}
	};
}

function normalizeInputSchema(schema: unknown) {
	if (schema && typeof schema === 'object' && !Array.isArray(schema)) return schema;
	return { type: 'object', properties: {} };
}

function toFunctionName(name: string) {
	const normalized = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
	return normalized || 'mcp_tool';
}

function extractToolCalls(response: unknown): ToolCall[] {
	if (!response || typeof response !== 'object') return [];
	const choices = (response as { choices?: unknown }).choices;
	if (!Array.isArray(choices)) return [];
	const first = choices[0] as { message?: { tool_calls?: unknown } } | undefined;
	const calls = first?.message?.tool_calls;
	if (!Array.isArray(calls)) return [];
	return calls.filter((call): call is ToolCall =>
		Boolean(call && typeof call === 'object' && typeof (call as { id?: unknown }).id === 'string')
	);
}

function toOpenAiMessages(messages: ChatMessage[]) {
	return messages.map(message => {
		if (message.role === 'assistant') {
			return {
				role: message.role,
				content: message.content,
				...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {})
			};
		}
		if (message.role === 'tool') {
			return {
				role: message.role,
				tool_call_id: message.tool_call_id,
				name: message.name,
				content: message.content
			};
		}
		return {
			role: message.role,
			content: message.content
		};
	});
}

function sendReadinessBlockers(args: {
	loading: boolean;
	displayRequestModel: string;
	prompt: string;
	modelOptionsCount: number;
	selectedKeyValue: string;
	apiKeyMode: 'saved' | 'raw';
	virtualKeysCount: number;
}) {
	const blockers: string[] = [];
	if (args.loading) blockers.push('Request in progress');
	if (args.modelOptionsCount === 0) blockers.push('Configure a model first');
	if (!args.displayRequestModel) blockers.push('Select a concrete model');
	return blockers;
}

async function executeToolCalls(
	calls: ToolCall[],
	tools: PlaygroundTool[],
	baseUrl: string,
	sessionId: string,
	bearerToken: string,
	setSessionId: (value: string) => void
) {
	const executions: ToolExecution[] = [];
	let activeSessionId =
		sessionId ||
		(await initializeMcpSession(baseUrl, 'agentgateway-ui-llm-playground', sessionId, bearerToken));
	setSessionId(activeSessionId);
	for (const call of calls) {
		const functionName = call.function?.name ?? '';
		const tool = tools.find(
			candidate => candidate.functionName === functionName || candidate.name === functionName
		);
		const args = parseToolArguments(call.function?.arguments);
		const response = await sendMcpJsonRpc({
			baseUrl,
			sessionId: activeSessionId,
			bearerToken,
			body: {
				jsonrpc: '2.0',
				id: nextRpcId(),
				method: 'tools/call',
				params: {
					name: tool?.name ?? functionName,
					arguments: args
				}
			}
		});
		if (response.sessionId) {
			activeSessionId = response.sessionId;
			setSessionId(response.sessionId);
		}
		executions.push({ call, tool, arguments: args, result: response.body });
	}
	return executions;
}

function parseToolArguments(value: string | undefined) {
	if (!value?.trim()) return {};
	const parsed = JSON.parse(value) as unknown;
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
	return parsed;
}

function toolResultText(result: unknown) {
	const payload =
		result && typeof result === 'object'
			? ((result as { result?: unknown }).result ?? result)
			: result;
	return typeof payload === 'string' ? payload : JSON.stringify(payload);
}

function summarizeToolResult(value: string) {
	try {
		const parsed = JSON.parse(value) as unknown;
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			const content = (parsed as { content?: unknown }).content;
			if (Array.isArray(content)) {
				const text = content
					.map(item =>
						item && typeof item === 'object' ? (item as { text?: unknown }).text : undefined
					)
					.find((item): item is string => typeof item === 'string' && item.trim().length > 0);
				if (text) return truncateOneLine(text, 160);
			}
		}
		return summarizeValue(parsed);
	} catch {
		return truncateOneLine(value, 160);
	}
}

function summarizeValue(value: unknown) {
	if (
		!value ||
		(typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
	) {
		return 'no arguments';
	}
	return truncateOneLine(typeof value === 'string' ? value : JSON.stringify(value), 160);
}

function numberValue(value: unknown) {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function addOptional(first: number | undefined, second: number | undefined) {
	if (first === undefined && second === undefined) return undefined;
	return (first ?? 0) + (second ?? 0);
}

function formatLatency(value: number) {
	return value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}s` : `${value}ms`;
}

function formatNumber(value: number) {
	return new Intl.NumberFormat().format(value);
}

function formatTokenMeta(meta: MessageMeta) {
	if (meta.inputTokens !== undefined || meta.outputTokens !== undefined) {
		return `${formatNumber(meta.inputTokens ?? 0)} in · ${formatNumber(meta.outputTokens ?? 0)} out`;
	}
	return `${formatNumber(meta.totalTokens ?? 0)} tokens`;
}

function formatCost(value: number) {
	return new Intl.NumberFormat(undefined, {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	}).format(value);
}

function truncateOneLine(value: string, max: number) {
	const line = value.replace(/\s+/g, ' ').trim();
	return line.length > max ? `${line.slice(0, max - 1)}...` : line;
}
