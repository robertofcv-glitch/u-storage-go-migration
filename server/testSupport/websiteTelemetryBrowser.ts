// Synthetic browser entry; real submission logic, no provider or app bypass.
import { submitWebsitePageView } from "../../client/src/lib/websiteTracking";
document.body.dataset.collection = await submitWebsitePageView(location.pathname, "es");
