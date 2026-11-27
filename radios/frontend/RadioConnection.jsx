import ConnectionForm from "../../shared/frontend/src/components/ConnectionForm.jsx";
import Icon from "../../shared/frontend/src/components/Icon.jsx";
import "./radio.css";

export default function RadioConnection(props) {
  return (
    <ConnectionForm {...props} radioMode initialHost="" title="Conectar ao rádio">
      <p className="radio-access-tip"><Icon name="ethernet" /> Ligue o rádio e conecte o computador por cabo.</p>
    </ConnectionForm>
  );
}
