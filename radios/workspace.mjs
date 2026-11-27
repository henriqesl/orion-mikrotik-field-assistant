import LinkConfiguration from "./frontend/RadioLink.jsx";
import AlignmentMonitor from "../shared/frontend/src/features/wireless/AlignmentMonitor.jsx";
import ConnectionForm from "./frontend/RadioConnection.jsx";
import Overview from "./frontend/RadioOverview.jsx";
import ConnectionHelp from "./frontend/ConnectionHelp.jsx";
import LinkValidation from "./frontend/RadioValidation.jsx";

export default {
  id: "radios",
  name: "RÁDIOS",
  title: "ORION — Rádios",
  components: { ConnectionForm, LinkConfiguration, AlignmentMonitor, Overview, ConnectionHelp, LinkValidation },
  tabs: [
    { id: "routeros", label: "Rádio", icon: "radio" },
    { id: "configuration", label: "Configurar", icon: "settings", capability: "wifi" },
    { id: "tests", label: "Testes", icon: "activity" },
  ],
};
