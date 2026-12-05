// Browser-only entry for the isolated attribution/database integration fixture.
import { captureAttribution, getQuoteSubmissionAttribution } from "../../client/src/lib/attribution";
captureAttribution();
(window as any).evidence = getQuoteSubmissionAttribution;
