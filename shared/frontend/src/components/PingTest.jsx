import { useEffect, useRef, useState } from "react";

import { runPing } from "../services/api.js";
import AssessmentBadge from "./AssessmentBadge.jsx";
import Icon from "./Icon.jsx";

function formatLatency(value) {
  return value === null ? "Sem resposta" : `${value} ms`;
}

function formatDelta(value, suffix = "") {
  if (value === null) return "Sem dado";
  const rounded = Math.round(value * 100) / 100;
  return `${rounded > 0 ? "+" : ""}${rounded}${suffix}`;
}

function PingTest({ connection, suggestedTarget, disabled = false, radioContext = false }) {
  const [target, setTarget] = useState("");
  const [sampleCount, setSampleCount] = useState(10);
  const [baseline, setBaseline] = useState(null);
  const [result, setResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const requestGeneration = useRef(0);
  const busy = useRef(false);
  const targetInput = useRef(null);
  const usedSuggestion = useRef(null);

  useEffect(() => {
    requestGeneration.current += 1;
    busy.current = false;
    setIsLoading(false); setResult(null); setBaseline(null); setErrorMessage(""); setTarget("");
    return () => { requestGeneration.current += 1; };
  }, [connection]);

  useEffect(() => {
    if (!suggestedTarget || suggestedTarget === usedSuggestion.current || busy.current || disabled) return;
    usedSuggestion.current = suggestedTarget;
    setTarget(suggestedTarget.host);
    targetInput.current?.focus();
  }, [suggestedTarget, disabled, isLoading]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy.current || disabled || !target.trim()) return;
    busy.current = true;
    const generation = ++requestGeneration.current;
    setIsLoading(true);
    setErrorMessage("");
    setResult(null);

    try {
      const measured = await runPing(connection, target.trim(), sampleCount);
      if (generation === requestGeneration.current) setResult(measured);
    } catch (error) {
      if (generation === requestGeneration.current) setErrorMessage(error.message);
    } finally {
      if (generation === requestGeneration.current) { busy.current = false; setIsLoading(false); }
    }
  }

  const comparableBaseline = baseline?.target === result?.target ? baseline : null;
  const comparison = comparableBaseline && result ? [
    {
      label: "Latência média",
      value: result.average_latency_ms === null || comparableBaseline.average_latency_ms === null
        ? null
        : result.average_latency_ms - comparableBaseline.average_latency_ms,
      suffix: " ms",
      lowerIsBetter: true,
    },
    {
      label: "Perda",
      value: result.packet_loss_percent - comparableBaseline.packet_loss_percent,
      suffix: " p.p.",
      lowerIsBetter: true,
    },
    {
      label: "Jitter",
      value: result.advanced_metrics?.jitter_ms == null || comparableBaseline.advanced_metrics?.jitter_ms == null
        ? null
        : result.advanced_metrics.jitter_ms - comparableBaseline.advanced_metrics.jitter_ms,
      suffix: " ms",
      lowerIsBetter: true,
    },
    {
      label: "Estabilidade",
      value: result.advanced_metrics?.stability_score == null || comparableBaseline.advanced_metrics?.stability_score == null
        ? null
        : result.advanced_metrics.stability_score - comparableBaseline.advanced_metrics.stability_score,
      suffix: " pts",
      lowerIsBetter: false,
    },
  ] : null;

  const health = result?.link_health ? (
    <section className="health-panel" aria-labelledby="health-title">
      <div className="health-score">
        <strong>{result.link_health.score}</strong>
        <span>/100</span>
      </div>
      <div className="health-content">
        <p>{radioContext ? "Qualidade da resposta ao destino" : "Saúde do enlace"}</p>
        <h3 id="health-title">{result.link_health.status_label}</h3>
        <p>{result.link_health.summary}</p>
        <div className="health-recommendation">
          <strong>Recomendação</strong>
          <span>{result.link_health.recommendation}</span>
        </div>

        <details className="health-details">
          <summary>Como a nota foi calculada</summary>
          <div className="health-components">
            {result.link_health.components.map((component) => (
              <div key={component.metric}>
                <div>
                  <strong>{component.label}</strong>
                  <span>Peso {component.weight}%</span>
                </div>
                <AssessmentBadge assessment={component.assessment} />
                <span className="component-score">
                  {component.metric_score === null
                    ? "Sem dado"
                    : `${component.metric_score}/100`}
                </span>
              </div>
            ))}
          </div>
        </details>
      </div>
    </section>
  ) : result?.link_health_unavailable_reason ? (
    <p className="health-unavailable">
      Nota geral indisponível: {result.link_health_unavailable_reason}
    </p>
  ) : null;
  const advancedMetrics = result?.advanced_metrics && (
  <>
    <div>
      <dt>Jitter</dt>
      <dd>{formatLatency(result.advanced_metrics.jitter_ms)}</dd>
    </div>
    <div>
      <dt>p95</dt>
      <dd>{formatLatency(result.advanced_metrics.p95_latency_ms)}</dd>
    </div>
    <div>
      <dt>p99</dt>
      <dd>{formatLatency(result.advanced_metrics.p99_latency_ms)}</dd>
    </div>
    <div>
      <dt>Variação</dt>
      <dd>{formatLatency(result.advanced_metrics.standard_deviation_ms)}</dd>
    </div>
    <div>
      <dt>Amplitude</dt>
      <dd>{formatLatency(result.advanced_metrics.latency_range_ms)}</dd>
    </div>
    <div>
      <dt>Cauda p99</dt>
      <dd>{formatLatency(result.advanced_metrics.tail_spread_ms)}</dd>
    </div>
    <div>
      <dt>Estabilidade</dt>
      <dd>{result.advanced_metrics.stability_score}/100</dd>
    </div>
  </>
  );

  return (
    <section className="diagnostic-card" aria-labelledby="ping-title">
      <div className="section-heading">
        <div>
          {!radioContext && <p className="card-kicker">Diagnóstico básico</p>}
          <h2 id="ping-title" className={radioContext ? "radio-icon-label" : undefined}>
            {radioContext && <Icon name="activity" />}{radioContext ? "Comunicação" : "Testar comunicação"}
          </h2>
        </div>
      </div>

      <form className="ping-form" onSubmit={handleSubmit}>
        <label className="field">
          <span>IP do destino</span>
          <input
            ref={targetInput}
            disabled={isLoading || disabled}
            inputMode="decimal"
            onChange={(event) => setTarget(event.target.value)}
            placeholder="Outro rádio, gateway ou internet"
            required
            value={target}
          />
        </label>
        <label className="field test-duration-field">
          <span>Duração do teste</span>
          <select
            disabled={isLoading || disabled}
            onChange={(event) => setSampleCount(Number(event.target.value))}
            value={sampleCount}
          >
            <option value="10">Rápido · 10 amostras</option>
            <option value="30">Estável · 30 amostras</option>
            <option value="60">Prolongado · 60 amostras</option>
          </select>
        </label>
        <button className="primary-button" disabled={isLoading || disabled} type="submit">
          {radioContext && <Icon name="activity" />}{isLoading ? "Testando…" : "Testar conexão"}
        </button>
      </form>

      {errorMessage && (
        <div className="inline-error" role="alert">
          {errorMessage}
        </div>
      )}

      {result && (
        <div className="ping-result" aria-live="polite">
          <header>
            <div>
              <span>Destino testado</span>
              <strong>{result.target}</strong>
            </div>
            <span
              className={
                result.received > 0
                  ? "ping-state ping-state--reachable"
                  : "ping-state"
              }
            >
              {result.received > 0 ? "Acessível" : "Sem resposta"}
            </span>
          </header>

          {!radioContext && health}

          <dl className="ping-metrics">
            <div>
              <dt>Perda</dt>
              <dd>{result.packet_loss_percent}%</dd>
              <div className="metric-assessment">
                <AssessmentBadge assessment={result.packet_loss_assessment} />
                {!radioContext && <small>{result.packet_loss_assessment.explanation}</small>}
              </div>
            </div>
            <div>
              <dt>Latência média</dt>
              <dd>{formatLatency(result.average_latency_ms)}</dd>
              <div className="metric-assessment">
                <AssessmentBadge
                  assessment={result.average_latency_assessment}
                />
                {!radioContext && <small>{result.average_latency_assessment.explanation}</small>}
              </div>
            </div>
            <div>
              <dt>Latência máxima</dt>
              <dd>{formatLatency(result.maximum_latency_ms)}</dd>
              <div className="metric-assessment">
                <AssessmentBadge
                  assessment={result.maximum_latency_assessment}
                />
                {!radioContext && <small>{result.maximum_latency_assessment.explanation}</small>}
              </div>
            </div>
            <div>
              <dt>Respostas</dt>
              <dd>
                {result.received}/{result.sent}
              </dd>
            </div>
            {!radioContext && advancedMetrics}
          </dl>

          {radioContext && (health || advancedMetrics) && <details className="radio-ping-details">
            <summary><Icon name="info" /> Detalhes do teste</summary>
            {health}
            {advancedMetrics && <dl className="ping-metrics">{advancedMetrics}</dl>}
          </details>}

          <p className="measurement-source">
            {result.advanced_metrics
              ? "Ping executado pelo MikroTik; métricas avançadas calculadas localmente."
              : result.measurement_source === "routeros_summary"
              ? "Métricas fornecidas pelo RouterOS."
              : "Métricas calculadas pelo ORION a partir das respostas."}
          </p>

          {comparison ? (
            <section className="test-comparison" aria-labelledby="comparison-title">
              <header>
                <div>
                  <span>Comparação da sessão</span>
                  <strong id="comparison-title">Resultado versus referência</strong>
                </div>
                <button className="text-button" onClick={() => setBaseline(result)} type="button">
                  Atualizar referência
                </button>
              </header>
              <div>
                {comparison.map((metric) => {
                  const improved = metric.value !== null && metric.value !== 0 &&
                    (metric.lowerIsBetter ? metric.value < 0 : metric.value > 0);
                  const worsened = metric.value !== null && metric.value !== 0 && !improved;
                  return (
                    <article className={improved ? "comparison-good" : worsened ? "comparison-bad" : ""} key={metric.label}>
                      <span>{metric.label}</span>
                      <strong>{formatDelta(metric.value, metric.suffix)}</strong>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : (
            <button className="baseline-button" onClick={() => setBaseline(result)} type="button">
              Salvar como referência para comparar
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export default PingTest;
