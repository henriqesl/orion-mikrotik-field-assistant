import { useCallback, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

import {
  applyMacBootstrap,
  discoverLanDevices,
  getMacBootstrapAdapters,
  openWinBox,
  previewMacBootstrap,
} from "../services/api.js";
import { isDesktopRuntime } from "../services/runtime.js";
import { withTls, needsCertificateAcknowledgement } from "../services/connectionSecurity.js";
import Icon from "./Icon.jsx";

const INITIAL_FORM = {
  host: "192.168.88.1",
  username: "admin",
  password: "",
  port: 8728,
  use_tls: false,
  verify_tls: true,
};

function isValidIpv4Cidr(value) {
  const match = value.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d|[12]\d|3[0-2])$/);
  if (!match) return false;
  const octets = match[1].split(".").map(Number);
  if (octets.some((part) => part > 255) || octets[0] === 0 || octets[0] === 127 || octets[0] >= 224) {
    return false;
  }

  const prefix = Number(match[2]);
  const address = octets.reduce((result, octet) => ((result << 8) | octet) >>> 0, 0);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (address & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return address !== network && address !== broadcast;
}

function isValidInterfaceName(value) {
  return value.trim().length > 0 && !/["\\;\r\n]/.test(value);
}

function suggestedManagementAddress(adapter) {
  const octets = String(adapter?.ipv4_address || "").split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return "";
  }
  const routerHost = octets[3] === 1 ? 254 : 1;
  return `${octets[0]}.${octets[1]}.${octets[2]}.${routerHost}/24`;
}

function ConnectionForm({ fieldSession, isLoading, onClearFieldSession, onConnect, initialHost = INITIAL_FORM.host, title = "Dados de acesso", radioMode = false, children }) {
  const [insecureAccepted, setInsecureAccepted] = useState(false);
  const [form, setForm] = useState(() => ({ ...INITIAL_FORM, host: initialHost }));
  const [lanDiscovery, setLanDiscovery] = useState({ status: "listening", devices: [] });
  const [discoveryError, setDiscoveryError] = useState("");
  const [openingMac, setOpeningMac] = useState("");
  const [winboxMessage, setWinboxMessage] = useState("");
  const [winboxMessageKind, setWinboxMessageKind] = useState("success");
  const [macPreparation, setMacPreparation] = useState("");
  const [needsWinboxPath, setNeedsWinboxPath] = useState(false);
  const [bootstrapAddress, setBootstrapAddress] = useState("");
  const [bootstrapInterface, setBootstrapInterface] = useState("ether1");
  const [networkAdapters, setNetworkAdapters] = useState([]);
  const [adapterIndex, setAdapterIndex] = useState("");
  const [bootstrapPreview, setBootstrapPreview] = useState(null);
  const [bootstrapStatus, setBootstrapStatus] = useState("");
  const [bootstrapBusy, setBootstrapBusy] = useState(false);
  const [bootstrapApplying, setBootstrapApplying] = useState(false);
  const [bootstrapConfirmed, setBootstrapConfirmed] = useState(false);
  const bootstrapRequest = useRef(null);
  const bootstrapRevision = useRef(0);
  const [endpointMessage, setEndpointMessage] = useState("");
  const [selectedDevice, setSelectedDevice] = useState(null);
  const [isDiscovering, setIsDiscovering] = useState(true);
  const discoveryInFlight = useRef(false);
  const adapterGeneration = useRef(0);
  const [adaptersLoading, setAdaptersLoading] = useState(false);
  const connecting = useRef(false);
  const [isConnecting, setIsConnecting] = useState(false);

  const refreshLanDevices = useCallback(async () => {
    if (discoveryInFlight.current) return;
    discoveryInFlight.current = true;
    setIsDiscovering(true);
    try {
      const result = await discoverLanDevices();
      setLanDiscovery(result);
      setDiscoveryError(result.message || (result.status === "unavailable" ? "A descoberta local está indisponível." : ""));
    } catch (error) {
      setDiscoveryError(error.message);
    } finally {
      discoveryInFlight.current = false;
      setIsDiscovering(false);
    }
  }, []);

  useEffect(() => {
    refreshLanDevices();
    const intervalId = window.setInterval(refreshLanDevices, 5_000);
    return () => window.clearInterval(intervalId);
  }, [refreshLanDevices]);

  useEffect(() => {
    if (!macPreparation) return;
    const preparedDevice = lanDiscovery.devices.find(
      (device) => device.mac_address === macPreparation,
    );
    if (
      preparedDevice?.ip_address
      && preparedDevice.ip_address !== "0.0.0.0"
    ) {
      setWinboxMessageKind("success");
      setWinboxMessage(`IP anunciado: ${preparedDevice.ip_address}. Selecione ${radioMode ? "Usar IP" : "Usar no ORION"} para acessar.`);
    }
  }, [macPreparation, lanDiscovery.devices, radioMode]);

  function invalidateBootstrap() {
    bootstrapRevision.current += 1;
    bootstrapRequest.current = null;
    setBootstrapPreview(null);
    setBootstrapConfirmed(false);
  }

  function updateField(event) {
    const { checked, name, type, value } = event.target;
    if (["host", "port", "verify_tls"].includes(name)) setInsecureAccepted(false);
    setForm((current) => ({
      ...current,
      [name]: type === "checkbox" ? checked : value,
    }));
    if (name === "username" || name === "password") invalidateBootstrap();
    if (name === "host" || name === "port") {
      setEndpointMessage("");
    }
    if (name === "host") {
      adapterGeneration.current += 1;
      setAdaptersLoading(false);
      setForm((current) => ({ ...current, password: "" }));
      setSelectedDevice(null);
      setMacPreparation("");
      invalidateBootstrap();
      setWinboxMessage("");
    }
  }

  function updateTls(event) {
    const useTls = event.target.checked;
    setInsecureAccepted(false);
    setForm((current) => withTls(current, useTls));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (connecting.current || isLoading || bootstrapBusy || bootstrapApplying || (radioMode && macPreparation)) return;
    if (needsCertificateAcknowledgement(form, insecureAccepted)) {
      setEndpointMessage("Mantenha a validação do certificado ou confirme explicitamente a exceção de bancada.");
      return;
    }

    if (/^\s*\d{1,3}(?:\.\d{1,3}){3}:\d+\s*$/.test(form.host)) {
      setEndpointMessage(
        radioMode ? "Informe somente o IP. Ajuste a porta da API em Porta da API e TLS."
          : "Informe somente o IP nesse campo. A porta externa da API fica em Opções avançadas → Porta da API.",
      );
      return;
    }

    const connection = {
      ...form,
      host: form.host.trim(),
      username: form.username.trim(),
      port: Number(form.port),
    };
    connecting.current = true;
    setIsConnecting(true);
    try {
      const succeeded = await onConnect(connection);
      if (succeeded) {
        setEndpointMessage("");
        setForm((current) => ({ ...current, password: "" }));
      } else if (![8728, 8729].includes(connection.port)) {
        setEndpointMessage(
          `A porta ${connection.port} foi tentada como API. Se ela redireciona para o WinBox (8291), o ORION não consegue usá-la; crie outro encaminhamento para a API ou use VPN.`,
        );
      }
    } catch (error) {
      setEndpointMessage(error.message || "Não foi possível concluir a conexão.");
    } finally {
      connecting.current = false;
      setIsConnecting(false);
    }
  }

  function useDeviceIp(device) {
    adapterGeneration.current += 1;
    setAdaptersLoading(false);
    setForm((current) => ({
      ...current,
      host: device.ip_address,
      password: selectedDevice?.mac_address === device.mac_address ? current.password : "",
    }));
    setSelectedDevice({ ...device });
    setMacPreparation("");
    invalidateBootstrap();
    setEndpointMessage("");
    setInsecureAccepted(false);
    setWinboxMessage("");
    window.requestAnimationFrame(() => {
      document.querySelector("#connection-credentials")?.scrollIntoView?.({
        behavior: "smooth",
        block: "center",
      });
      document.querySelector('input[name="password"]')?.focus();
    });
  }

  async function selectMacDevice(device) {
    if (!device.ip_address || device.ip_address === "0.0.0.0") {
      setSelectedDevice(null);
      setForm((current) => ({ ...current, host: "", password: "" }));
      setInsecureAccepted(false);
      setEndpointMessage("");
      setWinboxMessage("");
      setMacPreparation(device.mac_address);
      setBootstrapInterface(device.interface || "ether1");
      invalidateBootstrap();
      setBootstrapStatus("");
      const generation = ++adapterGeneration.current;
      setNetworkAdapters([]);
      setAdapterIndex("");
      setBootstrapAddress("");
      setAdaptersLoading(true);
      try {
        const adapters = await getMacBootstrapAdapters();
        if (generation !== adapterGeneration.current) return;
        setNetworkAdapters(adapters);
        if (adapters.length === 1) {
          setAdapterIndex(String(adapters[0].interface_index));
          setBootstrapAddress(suggestedManagementAddress(adapters[0]));
        } else {
          setBootstrapStatus(adapters.length
            ? "Escolha a placa de rede conectada ao rádio."
            : "Nenhuma placa IPv4 disponível. Confira a conexão do computador e tente novamente.");
        }
      } catch (error) {
        if (generation === adapterGeneration.current) setBootstrapStatus(error.message);
      } finally {
        if (generation === adapterGeneration.current) setAdaptersLoading(false);
      }
      return;
    }
    await handleOpenWinBox(device);
  }

  async function handleOpenWinBox(device, executablePath = null) {
    setOpeningMac(device.mac_address);
    setWinboxMessage("");
    try {
      const result = await openWinBox(device.mac_address, form.username, {
        executablePath,
        tryBlankPassword: form.password === "",
      });
      setNeedsWinboxPath(false);
      setWinboxMessageKind("success");
      setWinboxMessage(result.summary);
    } catch (error) {
      if (error.message.includes("WinBox não encontrado")) {
        setNeedsWinboxPath(true);
      }
      setWinboxMessageKind("error");
      setWinboxMessage(error.message);
    } finally {
      setOpeningMac("");
    }
  }

  async function chooseWinBox(device) {
    if (!isDesktopRuntime()) {
      setWinboxMessageKind("error");
      setWinboxMessage(
        "A seleção do WinBox pela tela está disponível no aplicativo desktop.",
      );
      return;
    }

    const executablePath = await openDialog({
      directory: false,
      multiple: false,
      title: "Localizar o WinBox oficial",
      filters: [{ name: "WinBox", extensions: ["exe"] }],
    });
    if (executablePath) {
      await handleOpenWinBox(device, executablePath);
    }
  }

  function bootstrapPayload(device) {
    return {
      mac_address: device.mac_address,
      username: form.username,
      password: form.password,
      adapter_index: Number(adapterIndex),
      router_interface: bootstrapInterface.trim(),
      management_address: bootstrapAddress.trim(),
    };
  }

  async function inspectMacBootstrap(device) {
    const address = bootstrapAddress.trim();
    const interfaceName = bootstrapInterface.trim();
    if (!isValidIpv4Cidr(address) || !isValidInterfaceName(interfaceName) || !adapterIndex) {
      setBootstrapStatus("Informe o IP, a interface do MikroTik e a placa de rede conectada.");
      return;
    }
    setBootstrapBusy(true);
    setBootstrapStatus("");
    invalidateBootstrap();
    try {
      const payload = bootstrapPayload(device);
      const revision = bootstrapRevision.current;
      const preview = await previewMacBootstrap(payload);
      if (revision !== bootstrapRevision.current) return;
      if (preview.target_mac.toUpperCase() !== payload.mac_address.toUpperCase()) {
        throw new Error("A prévia não corresponde ao equipamento selecionado. Verifique novamente.");
      }
      bootstrapRequest.current = payload;
      setBootstrapPreview(preview);
    } catch (error) {
      setBootstrapStatus(error.message);
    } finally {
      setBootstrapBusy(false);
    }
  }

  async function confirmMacBootstrap(device) {
    const payload = bootstrapRequest.current;
    if (bootstrapBusy || !bootstrapConfirmed || !payload ||
        JSON.stringify(payload) !== JSON.stringify(bootstrapPayload(device))) {
      invalidateBootstrap();
      setBootstrapStatus("Os dados mudaram. Verifique a configuração novamente antes de aplicar.");
      return;
    }
    setBootstrapApplying(true);
    bootstrapRequest.current = null;
    setBootstrapBusy(true);
    setBootstrapStatus("");
    try {
      const result = await applyMacBootstrap(payload);
      const connection = {
        ...form,
        host: result.host,
        port: result.api_port,
        use_tls: false,
        verify_tls: true,
      };
      setForm(connection);
      setBootstrapStatus("IP aplicado. Conectando pela API do RouterOS…");
      const connected = await onConnect(connection);
      if (connected) {
        setMacPreparation("");
        setForm((current) => ({ ...current, password: "" }));
      } else {
        setBootstrapStatus("O IP foi aplicado. Use Conectar e identificar para tentar novamente.");
      }
    } catch (error) {
      setBootstrapStatus(error.message);
    } finally {
      invalidateBootstrap();
      setBootstrapApplying(false);
      setBootstrapBusy(false);
    }
  }

  const preparedDevice = macPreparation
    ? lanDiscovery.devices.find(
      (device) => device.mac_address === macPreparation,
    ) || { mac_address: macPreparation }
    : null;
  const bootstrapReady = isValidIpv4Cidr(bootstrapAddress)
    && isValidInterfaceName(bootstrapInterface)
    && Boolean(adapterIndex)
    && Boolean(form.username.trim())
    && !adaptersLoading;

  const credentials = <>
        <label className="field">
          <span>Usuário</span>
          <input
            autoComplete="off"
            name="username"
            onChange={updateField}
            required
            value={form.username}
          />
        </label>

        <label className="field">
          <span>Senha</span>
          <input
            autoComplete="off"
            name="password"
            onChange={updateField}
            type="password"
            value={form.password}
          />
        </label>
  </>;

  return (
    <form className="connection-form" onSubmit={handleSubmit} onInvalidCapture={radioMode ? (event) => {
      const details = event.target.closest("details");
      if (details) details.open = true;
    } : undefined}>
      <fieldset className="connection-fields" disabled={bootstrapApplying || isLoading || isConnecting}>
      <div className="section-heading">
        <div>
          {!radioMode && <p className="card-kicker">Conectar ao equipamento</p>}
          <h2 className={radioMode ? "radio-icon-label" : undefined}>{radioMode && <Icon name="link" />}{title}</h2>
        </div>
      </div>

      {children}

      {fieldSession && (
        <aside className="field-session-banner" role="status">
          <div>
            <span>{radioMode ? "Configuração do enlace" : "Sessão temporária de enlace"}</span>
            <strong>
              {fieldSession.next_role === "station"
                ? (radioMode ? "Conecte o próximo rádio (Station)" : "Conecte agora o equipamento que será a Station")
                : fieldSession.next_role === "complete" ? "Configuração conferida. Reconecte um dos rádios para testar o enlace"
                : "Conecte o equipamento que será o AP"}
            </strong>
            <small>{fieldSession.ssid}{!radioMode && " · os dados serão descartados ao encerrar a sessão"}</small>
          </div>
          <button onClick={onClearFieldSession} type="button">Encerrar sessão</button>
        </aside>
      )}

      <section className="lan-discovery" aria-labelledby="lan-discovery-title">
        <header>
          <div>
            <strong id="lan-discovery-title" className={radioMode ? "radio-icon-label" : undefined}>
              {radioMode && <Icon name="network" />}{radioMode ? "Equipamentos na rede" : "MikroTiks na rede"}
            </strong>
            {!radioMode && <span>Equipamentos encontrados na rede local</span>}
          </div>
          <button disabled={isLoading || isDiscovering} onClick={refreshLanDevices} type="button">
            {radioMode && <Icon name="refresh" />}
            {isDiscovering ? "Buscando…" : "Atualizar"}
          </button>
        </header>

        {lanDiscovery.devices.length > 0 ? (
          <div className="lan-device-list">
            {lanDiscovery.devices.map((device) => {
              const hasUsableIp = device.ip_address && device.ip_address !== "0.0.0.0";
              const isSelected = selectedDevice?.mac_address === device.mac_address && selectedDevice?.ip_address === device.ip_address;
              return (
                <article
                  className={isSelected
                    ? "lan-device lan-device--selected"
                    : "lan-device"}
                  key={device.mac_address}
                >
                  <div className="lan-device__identity">
                    <strong>{device.identity || "MikroTik sem identidade"}</strong>
                    <span>{device.board || device.platform || "Modelo não informado"}</span>
                  </div>
                  <div className="lan-device__addresses">
                    <span>{hasUsableIp ? device.ip_address : "IP não anunciado"}</span>
                    <small>{device.mac_address}</small>
                  </div>
                  <div className="lan-device__actions">
                    {hasUsableIp && (
                      <button
                        className="lan-device__primary-action"
                        disabled={isLoading || bootstrapBusy}
                        aria-pressed={isSelected}
                        onClick={() => useDeviceIp(device)}
                        type="button"
                      >
                        {radioMode && <Icon name={isSelected ? "check" : "arrow"} />}
                        {isSelected ? "Selecionado" : radioMode ? "Usar IP" : "Usar no ORION"}
                      </button>
                    )}
                    <button
                      className={!hasUsableIp ? "lan-device__primary-action" : "lan-device__secondary-action"}
                      disabled={isLoading || bootstrapBusy || openingMac === device.mac_address}
                      onClick={() => selectMacDevice(device)}
                      type="button"
                    >
                      {openingMac === device.mac_address
                        ? "Abrindo…"
                        : hasUsableIp ? "Abrir no WinBox" : "Preparar por MAC"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="lan-discovery__empty" role="status">
            {isDiscovering ? "Buscando equipamentos na rede local…"
              : discoveryError ? "Descoberta indisponível. Você ainda pode informar o IP."
                : radioMode ? "Nenhum equipamento encontrado. Se souber o IP, informe abaixo."
                  : "Nenhum equipamento anunciado até agora. A busca continua; se souber o IP, informe abaixo."}
          </p>
        )}

        {preparedDevice && (
            <section className="mac-access-panel" aria-labelledby="mac-access-title">
              <header>
                <div>
                  <p className="card-kicker">Acesso inicial</p>
                  <strong id="mac-access-title">
                    {preparedDevice.identity || preparedDevice.mac_address}
                  </strong>
                </div>
                <button onClick={() => { setMacPreparation(""); adapterGeneration.current += 1; setAdaptersLoading(false); invalidateBootstrap(); }} type="button">
                  {radioMode ? "Voltar ao acesso por IP" : "Fechar"}
                </button>
              </header>

              <div className="form-grid">{credentials}</div>
              <div className="mac-access-panel__terminal">
                  <div>
                    <strong>Preparar acesso por IP</strong>
                    <span>Primeiro, informe as credenciais e verifique a configuração. Nada será aplicado nessa verificação.</span>
                  </div>
                  <div className="mac-access-panel__network-fields">
                    <label className="field">
                        <span>IP de acesso do MikroTik</span>
                      <input
                        inputMode="decimal"
                        onChange={(event) => {
                          setBootstrapAddress(event.target.value);
                          invalidateBootstrap();
                          setBootstrapStatus("");
                        }}
                        placeholder="Selecione a placa de rede para sugerir"
                        value={bootstrapAddress}
                      />
                    </label>
                    <label className="field">
                      <span>Porta conectada no MikroTik</span>
                      <input
                        onChange={(event) => {
                          setBootstrapInterface(event.target.value);
                          invalidateBootstrap();
                          setBootstrapStatus("");
                        }}
                        placeholder="Ex.: ether1"
                        value={bootstrapInterface}
                      />
                    </label>
                    <label className="field field--wide">
                      <span>Placa de rede deste computador</span>
                      <select
                        onChange={(event) => {
                          setAdapterIndex(event.target.value);
                          invalidateBootstrap();
                          const adapter = networkAdapters.find(
                            (item) => String(item.interface_index) === event.target.value,
                          );
                          const suggestion = suggestedManagementAddress(adapter);
                          if (suggestion) setBootstrapAddress(suggestion);
                        }}
                        value={adapterIndex}
                      >
                        <option value="">{adaptersLoading ? "Lendo placas de rede…" : "Selecione a conexão por cabo"}</option>
                        {networkAdapters.map((adapter) => (
                          <option key={`${adapter.interface_index}-${adapter.ipv4_address}`} value={adapter.interface_index}>
                            {adapter.name} · {adapter.ipv4_address}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {bootstrapPreview && (
                    <div className="mac-bootstrap-preview">
                      <div>
                        <span>Configuração encontrada</span>
                        <strong>{bootstrapPreview.current.identity || "Sem identidade"}</strong>
                        <small>{bootstrapPreview.current.addresses.length
                          ? bootstrapPreview.current.addresses.join(" · ")
                          : "Nenhum IP configurado"}</small>
                        <small>API {bootstrapPreview.current.api_enabled ? "ativa" : "inativa"}
                          {bootstrapPreview.current.api_port ? ` · porta ${bootstrapPreview.current.api_port}` : ""}</small>
                      </div>
                      <ul>{bootstrapPreview.commands.map((command) => <li key={command}>{command}</li>)}</ul>
                    </div>
                  )}
                  {bootstrapPreview?.warnings?.length > 0 && (
                    <ul className="configuration-warnings">
                      {bootstrapPreview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  )}
                  {bootstrapPreview && (
                    <label className="check-field">
                      <input type="checkbox" checked={bootstrapConfirmed} onChange={(event) => setBootstrapConfirmed(event.target.checked)} />
                      <span>Conferi o equipamento, o IP e as alterações acima.</span>
                    </label>
                  )}
                  <div className="mac-access-panel__command-actions">
                    {!bootstrapPreview ? (
                      <button disabled={!bootstrapReady || bootstrapBusy} onClick={() => inspectMacBootstrap(preparedDevice)} type="button">
                        {bootstrapBusy ? "Verificando…" : "Verificar configuração atual"}
                      </button>
                    ) : (
                      <button disabled={bootstrapBusy || !bootstrapConfirmed} onClick={() => confirmMacBootstrap(preparedDevice)} type="button">
                        {bootstrapBusy ? "Preparando…" : "Aplicar IP e conectar"}
                      </button>
                    )}
                    <span>A sessão MAC é temporária; o IP adicionado permanece no equipamento após desconectar.</span>
                  </div>
                  {bootstrapStatus && <small>{bootstrapStatus}</small>}
                </div>

              <details className="mac-access-panel__fallback">
                <summary>Plano B: abrir o WinBox</summary>
                {needsWinboxPath ? (
                  <div className="mac-access-panel__locator">
                    <div>
                      <strong>Localize o WinBox uma única vez</strong>
                      <span>Use este caminho se o MAC Server do RouterOS estiver desativado.</span>
                    </div>
                    <button onClick={() => chooseWinBox(preparedDevice)} type="button">
                      Selecionar winbox.exe
                    </button>
                  </div>
                ) : (
                  <button onClick={() => handleOpenWinBox(preparedDevice)} type="button">
                    Abrir WinBox
                  </button>
                )}
              </details>
            </section>
        )}

        {discoveryError && <p className="lan-discovery__warning">{discoveryError}</p>}
        {winboxMessage && (
          <p className={winboxMessageKind === "error" ? "lan-discovery__warning" : "lan-discovery__message"}>
            {winboxMessage}
          </p>
        )}
      </section>

      {(!radioMode || !preparedDevice) && <>
      {selectedDevice ? (
        <aside className="connection-target" aria-label="Equipamento selecionado" role="status">
          <strong>{selectedDevice.identity || "MikroTik"}</strong>
          <span>{selectedDevice.board || selectedDevice.platform || "Modelo não informado"} · {selectedDevice.ip_address}</span>
          <span>MAC {selectedDevice.mac_address}</span>
          {!radioMode && <small>Selecionado para acesso. Informe as credenciais deste equipamento.</small>}
        </aside>
      ) : !radioMode && <div className="connection-selection-hint">
        <span>1</span>
        <strong>Escolha acima ou informe o IP</strong>
        <b>2</b>
        <strong>Informe o acesso abaixo</strong>
        <b>3</b>
        <strong>Conecte e revise antes de alterar</strong>
      </div>}

      <div className="form-grid" id="connection-credentials">
        <label className="field field--wide">
          <span>Endereço IP</span>
          <input
            autoFocus={!radioMode}
            inputMode="decimal"
            name="host"
            onChange={updateField}
            placeholder="Ex.: 192.168.88.1"
            required
            value={form.host}
          />
        </label>

        {!preparedDevice && credentials}

      </div>

      <details className="advanced-options">
        <summary>
          <span>{radioMode && <Icon name="settings" />}{radioMode ? "Porta da API e TLS" : "Opções avançadas"}</span>
          <small>
            {form.use_tls ? `API-SSL · porta ${form.port}` : `API · porta ${form.port}`}
          </small>
        </summary>

        <div className="advanced-grid">
          <label className="field">
            <span>Porta da API</span>
            <input
              max="65535"
              min="1"
              name="port"
              onChange={updateField}
              required
              type="number"
              value={form.port}
            />
          </label>

          <div className="connection-options">
            <label className="check-field">
              <input
                checked={form.use_tls}
                name="use_tls"
                onChange={updateTls}
                type="checkbox"
              />
              <span>Usar conexão segura (TLS)</span>
            </label>

            {form.use_tls && (
              <label className="check-field">
                <input
                  checked={form.verify_tls}
                  name="verify_tls"
                  onChange={updateField}
                  type="checkbox"
                />
                <span>Validar certificado do MikroTik (recomendado)</span>
              </label>
            )}
          </div>
        </div>

        {form.use_tls && <p className="security-note">O certificado é do MikroTik/API-SSL, não o BIONIC-ORION-Trust.cer do instalador. Ele precisa ser confiável neste computador e corresponder ao IP usado.</p>}
        {form.use_tls && !form.verify_tls && <label className="check-field">
          <input type="checkbox" checked={insecureAccepted} onChange={(event) => setInsecureAccepted(event.target.checked)} />
          <span>Exceção de bancada: entendo que a identidade do MikroTik não será validada.</span>
        </label>}
        {!form.use_tls && (
          <p className="security-note">
            A API padrão deve ser usada somente na rede local da instalação.
            Para redes não confiáveis, habilite API-SSL no MikroTik.
          </p>
        )}
      </details>

      {endpointMessage && (
        <p className="security-note" role="alert">{endpointMessage}</p>
      )}

      {radioMode && <details className="radio-inline-help">
        <summary><Icon name="info" /> O rádio não apareceu?</summary>
        <p>Confira a alimentação e o cabo. A descoberta pode estar desativada; se souber o IP, informe acima.</p>
        <p>Se o rádio aparecer sem IP anunciado, use <strong>Preparar por MAC</strong> ou informe o IP conhecido.</p>
      </details>}

      <button className="primary-button" disabled={isLoading || isConnecting || bootstrapBusy} type="submit">
        {radioMode && <Icon name="link" />}
        {isLoading || isConnecting ? "Conectando…" : radioMode ? "Conectar" : "Conectar e identificar"}
      </button>
      </>}
      </fieldset>
    </form>
  );
}

export default ConnectionForm;
