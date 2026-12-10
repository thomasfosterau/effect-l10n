import * as Translation from "../../../Translation";
import * as checkout from "../src/l10n/checkout.messages";

export default Translation.partial(checkout, "pl", {
  "checkout.total": "Suma: {$amount :currency currency=EUR}",
});
