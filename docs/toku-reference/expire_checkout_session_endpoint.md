---
updatedAt: 2026-08-25T20:20:24.000Z
agentTools:
  projectIndex: https://docs.trytoku.com/llms.txt
---

# Expirar Checkout Session

Expira manualmente una Checkout Session y la deja en estado `EXPIRED`, de modo que ya no se pueda pagar con ella.

Se usa para cerrar antes de tiempo un enlace de pago que ya no debe usarse, sin esperar su `expiration_datetime`.

Solo se puede expirar una sesión que esté en estado `OPEN`; sobre una sesión ya completada o ya expirada la operación responde 409. No devuelve cuerpo.

# OpenAPI definition

```json
{
  "components": {
    "schemas": {
      "HTTPValidationError": {
        "properties": {
          "detail": {
            "items": {
              "$ref": "#/components/schemas/ValidationError"
            },
            "title": "Detail",
            "type": "array"
          }
        },
        "title": "HTTPValidationError",
        "type": "object"
      },
      "ValidationError": {
        "properties": {
          "loc": {
            "items": {
              "anyOf": [
                {
                  "type": "string"
                },
                {
                  "type": "integer"
                }
              ]
            },
            "title": "Location",
            "type": "array"
          },
          "msg": {
            "title": "Message",
            "type": "string"
          },
          "type": {
            "title": "Error Type",
            "type": "string"
          }
        },
        "required": [
          "loc",
          "msg",
          "type"
        ],
        "title": "ValidationError",
        "type": "object"
      }
    },
    "securitySchemes": {
      "ApiKeyAuth": {
        "description": "Toku public API key. Send it in the x-api-key header on every request.",
        "in": "header",
        "name": "x-api-key",
        "type": "apiKey"
      }
    }
  },
  "info": {
    "title": "Recursos secundarios",
    "version": "1.0.0"
  },
  "openapi": "3.1.0",
  "paths": {
    "/{country_code}/checkout-sessions/{checkout_session_id}/expire": {
      "post": {
        "description": "Expira manualmente una Checkout Session y la deja en estado `EXPIRED`, de modo que ya no se pueda pagar con ella.\n\nSe usa para cerrar antes de tiempo un enlace de pago que ya no debe usarse, sin esperar su `expiration_datetime`.\n\nSolo se puede expirar una sesión que esté en estado `OPEN`; sobre una sesión ya completada o ya expirada la operación responde 409. No devuelve cuerpo.",
        "operationId": "expire_checkout_session_endpoint",
        "parameters": [
          {
            "description": "País de la organización sobre la que se opera, como primer segmento de la ruta: `cl` (Chile), `mx` (México) o `br` (Brasil).",
            "in": "path",
            "name": "country_code",
            "required": true,
            "schema": {
              "enum": [
                "cl",
                "mx",
                "br"
              ],
              "title": "CountryCode",
              "type": "string"
            }
          },
          {
            "description": "Identificador único de la Checkout Session.",
            "in": "path",
            "name": "checkout_session_id",
            "required": true,
            "schema": {
              "description": "Identificador único de la Checkout Session.",
              "format": "uuid",
              "title": "Checkout Session Id",
              "type": "string"
            }
          }
        ],
        "responses": {
          "204": {
            "description": "Successful Response"
          },
          "404": {
            "content": {
              "application/json": {
                "example": {
                  "detail": "Checkout session not found."
                }
              }
            },
            "description": "No existe una Checkout Session con ese identificador en la organización autenticada."
          },
          "409": {
            "content": {
              "application/json": {
                "example": {
                  "detail": "Invalid state transition."
                }
              }
            },
            "description": "La Checkout Session ya no está en estado `OPEN`, así que no se puede expirar."
          },
          "422": {
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/HTTPValidationError"
                }
              }
            },
            "description": "Validation Error"
          }
        },
        "summary": "Expirar Checkout Session",
        "tags": [
          "Checkout Session"
        ]
      }
    }
  },
  "security": [
    {
      "ApiKeyAuth": []
    }
  ],
  "servers": [
    {
      "description": "Production",
      "url": "https://api.trytoku.com"
    }
  ],
  "tags": [
    {
      "description": "Ciclo de vida de una Checkout Session: creación, consulta, actualización de su vencimiento y expiración. Incluye las operaciones que consume el portal de pago de Toku y las que ejecutan procesos internos de forma asíncrona.",
      "name": "Checkout Session"
    }
  ],
  "x-toku-api-version": "2026-10-08",
  "x-toku-dto-versions": {
    "DTOAccountPaymentInstrument": "DTOAccountPaymentInstrumentV1",
    "DTOAggregatedPaymentMethod": "DTOAggregatedPaymentMethodV2",
    "DTOAggregatedTransaction": "DTOAggregatedTransactionV2",
    "DTOBankAccountPaymentMethod": "DTOBankAccountPaymentMethodV1",
    "DTOBoletoPaymentInstrument": "DTOBoletoPaymentInstrumentV2",
    "DTOBrPaymentInstrument": "DTOBrPaymentInstrumentV2",
    "DTOCardPaymentInstrument": "DTOCardPaymentInstrumentV1",
    "DTOCardPaymentMethod": "DTOCardPaymentMethodV1",
    "DTOCashClPaymentInstrument": "DTOCashClPaymentInstrumentV1",
    "DTOCashMxPaymentInstrument": "DTOCashMxPaymentInstrumentV1",
    "DTOClPaymentInstrument": "DTOClPaymentInstrumentV2",
    "DTOCustomer": "DTOCustomerV2",
    "DTOInvoice": "DTOInvoiceV4",
    "DTOMxPaymentInstrument": "DTOMxPaymentInstrumentV3",
    "DTOPacManagementPaymentInstrument": "DTOPacManagementPaymentInstrumentV1",
    "DTOPatpassPaymentInstrument": "DTOPatpassPaymentInstrumentV1",
    "DTOPaymentIntent": "DTOPaymentIntentV5",
    "DTOPaymentMethod": "DTOPaymentMethodV7",
    "DTOPixPaymentInstrument": "DTOPixPaymentInstrumentV1",
    "DTOPixPaymentMethod": "DTOPixPaymentMethodV1",
    "DTOReferencedPaymentMXInstrument": "DTOReferencedPaymentMXInstrumentV1",
    "DTOTransaction": "DTOTransactionV10",
    "DTOTransferClPaymentInstrument": "DTOTransferClPaymentInstrumentV2",
    "DTOTransferMxPaymentInstrument": "DTOTransferMxPaymentInstrumentV1",
    "DTOUpdatedFields": "DTOUpdatedFieldsV1",
    "DTOWalletMovement": "DTOWalletMovementV1",
    "DTOWalletPaymentInstrument": "DTOWalletPaymentInstrumentV2"
  },
  "x-toku-schema-names": {
    "ApiCards_PaymentIntentGateway": "PaymentIntentGateway",
    "ApiPaymentMethod_AssociatePaymentMethodResponse": "AssociatePaymentMethodResponse",
    "ApiPaymentMethod_DTOPaymentMethodV7": "PaymentMethod",
    "ApiPaymentTransaction_DTOTransactionV10": "Transaction",
    "ApiPaymentTransaction_PaymentIntentGateway": "PaymentIntentGateway",
    "ApiPaymentTransaction_TransactionStatus": "TransactionStatus",
    "ApiRefund_PaymentIntentGateway": "PaymentIntentGateway",
    "ApiRenditionFile_BusinessDaysBeforeFilter": "BusinessDaysBeforeFilter",
    "ApiRenditionFile_DaysBeforeFilter": "DaysBeforeFilter",
    "ApiRenditionFile_DueDatesDaysFutureFilter": "DueDatesDaysFutureFilter",
    "ApiRenditionFile_EntityRestrictions": "EntityRestrictions",
    "ApiRenditionFile_NewestNInvoicesFilter": "NewestNInvoicesFilter",
    "ApiRenditionFile_OldestNInvoicesFilter": "OldestNInvoicesFilter",
    "ApiRenditionFile_PaymentIntentGateway": "PaymentIntentGateway",
    "Boleto_PaymentIntentGateway": "PaymentIntentGateway",
    "CheckoutApi_AccountDetailsResponse": "AccountDetailsResponse",
    "CheckoutApi_CheckoutSessionResponse": "CheckoutSession",
    "ClientPaymentPortalBackend_CheckoutSessionResponse": "CheckoutSessionResponse",
    "CollectionStrategist_PaymentIntentGateway": "PaymentIntentGateway",
    "CollectionStrategist_SubTreeConfiguration": "SubTreeConfiguration",
    "DTOAccountPaymentInstrumentV1": "AccountPaymentInstrument",
    "DTOAggregatedTransactionV2": "AggregatedTransaction",
    "DTOAppliedAdjustmentDocumentV1": "AppliedAdjustmentDocument",
    "DTOBoletoPaymentInstrumentV2": "BoletoPaymentInstrument",
    "DTOBrPaymentInstrumentV2": "BrPaymentInstrument",
    "DTOCardPaymentInstrumentV1": "CardPaymentInstrument",
    "DTOCardPaymentMethodV1": "CardPaymentMethod",
    "DTOCashClPaymentInstrumentV1": "CashClPaymentInstrument",
    "DTOCashMxPaymentInstrumentV1": "CashMxPaymentInstrument",
    "DTOClPaymentInstrumentV2": "ClPaymentInstrument",
    "DTOInvoiceV4": "Invoice",
    "DTOMxPaymentInstrumentV3": "MxPaymentInstrument",
    "DTOPacManagementPaymentInstrumentV1": "PacManagementPaymentInstrument",
    "DTOPatpassPaymentInstrumentV1": "PatpassPaymentInstrument",
    "DTOPaymentIntentV5": "PaymentIntent",
    "DTOPixPaymentInstrumentV1": "PixPaymentInstrument",
    "DTOPixPaymentMethodV1": "PixPaymentMethod",
    "DTOReferencedPaymentMXInstrumentV1": "ReferencedPaymentMXInstrument",
    "DTOTransferClPaymentInstrumentV2": "TransferClPaymentInstrument",
    "DTOTransferMxPaymentInstrumentV1": "TransferMxPaymentInstrument",
    "DTOUpdatedFieldsV1": "UpdatedFields",
    "DTOWalletMovementV1": "WalletMovement",
    "DTOWalletPaymentInstrumentV2": "WalletPaymentInstrument",
    "GetCustomerResponse": "Customer",
    "GetSubscriptionResponse": "Subscription",
    "PayoutsBeneficiaryService_ApprovalFlowsStatus": "ApprovalFlowsStatus",
    "PayoutsBeneficiaryService_Beneficiary": "Beneficiary",
    "PayoutsBeneficiaryService_BeneficiaryAccount": "BeneficiaryAccount",
    "PayoutsBeneficiaryService_BeneficiaryAccountVerification": "BeneficiaryAccountVerification",
    "PayoutsBeneficiaryService_IdentityDocument": "IdentityDocument",
    "PayoutsBeneficiaryService_VerificationStatus": "VerificationStatus",
    "PayoutsDataIngestionService_DisbursementType": "DisbursementType",
    "RiskValidatorsService_PaymentIntentGateway": "PaymentIntentGateway",
    "WebhookEndpointResponse": "WebhookEndpoint"
  }
}
```