---
updatedAt: 2026-08-25T20:21:57.000Z
agentTools:
  projectIndex: https://docs.trytoku.com/llms.txt
---

# Crear Refund de Transaction

Devuelve el dinero de un pago, total o parcialmente.

Se usa para reversar un pago ya cobrado. Toku registra la devolución como una Transaction propia de tipo `REVERSED`, ligada al pago original, y la aplica sobre las Invoices que ese pago había saldado.

Si se omite `refund_amount`, se devuelve el monto total del pago. Para devolver solo una parte, indica el monto; y si el pago saldó varias Invoices, usa `invoice_refund_details` para precisar cuánto corresponde a cada una.

La operación no es idempotente: cada llamada crea una devolución nueva y las parciales se acumulan sobre el mismo pago, así que reenviar la misma petición vuelve a devolver el monto mientras quede saldo; cuando ya no queda, la petición es rechazada con estado 400.

Cuando la devolución se envía al gateway en línea, la respuesta ya trae el desenlace y el comprobante. En los productos que se devuelven por lote o de forma asíncrona, `success` llega en `false` con `error` en `null`: la devolución quedó iniciada y el gateway la confirma después.

# OpenAPI definition

```json
{
  "components": {
    "schemas": {
      "InvoiceRefundDetails": {
        "description": "Monto a devolver sobre una Invoice puntual saldada por la Transaction.",
        "properties": {
          "id_invoice": {
            "description": "Identificador de la Invoice a devolver.",
            "example": "in_pBf2NL0d0gvBM7Ei_1E3HIWnTN4W93_O",
            "title": "Id Invoice",
            "type": "string"
          },
          "refund_amount": {
            "description": "Monto a devolver sobre esta Invoice. Si se omite, Toku toma el monto total de la devolución para esta Invoice.",
            "title": "Refund Amount",
            "type": "number"
          }
        },
        "required": [
          "id_invoice"
        ],
        "title": "InvoiceRefundDetails",
        "type": "object"
      },
      "PublicRefundResponse": {
        "description": "Resultado de una devolución solicitada a través del API pública.",
        "properties": {
          "additional_data": {
            "description": "Datos que devolvió el gateway. En las devoluciones que se envían al gateway en línea trae el detalle de su respuesta; en los flujos por lote y asíncronos llega vacío.",
            "title": "Additional Data",
            "type": "object"
          },
          "error": {
            "description": "Motivo por el que la devolución no pudo cerrarse. Llega en `null` cuando no hubo error.",
            "title": "Error",
            "type": "string"
          },
          "id": {
            "description": "Identificador de la Transaction `REVERSED` creada para esta devolución.",
            "example": "trs_pBf2NL0d0gvBM7Ei_1E3HIWnTN4W93_O",
            "title": "Id",
            "type": "string"
          },
          "receipt_url": {
            "description": "URL del comprobante de la devolución. Se emite en las devoluciones que se envían al gateway en línea y quedaron exitosas; en los flujos por lote y asíncronos llega en `null`.",
            "title": "Receipt Url",
            "type": "string"
          },
          "success": {
            "description": "Indica si la devolución quedó cerrada correctamente. En los productos de devolución asíncrona llega en `false` con `error` en `null`, porque la confirmación del gateway se recibe más tarde.",
            "title": "Success",
            "type": "boolean"
          }
        },
        "required": [
          "id",
          "success"
        ],
        "title": "PublicRefundResponse",
        "type": "object"
      },
      "RefundTransactionPublicInterface": {
        "description": "Solicitud de devolución sobre una Transaction.",
        "properties": {
          "disable_automatic_payments": {
            "default": false,
            "description": "Indica si se deshabilita el cobro automático de las Invoices asociadas a la Transaction.",
            "title": "Disable Automatic Payments",
            "type": "boolean"
          },
          "id_transaction": {
            "description": "Identificador de la Transaction a devolver.",
            "example": "trs_pBf2NL0d0gvBM7Ei_1E3HIWnTN4W93_O",
            "title": "Id Transaction",
            "type": "string"
          },
          "invoice_refund_details": {
            "description": "Detalle de cuánto devolver por cada Invoice. Si se omite, la devolución se aplica sobre las Invoices que la Transaction había saldado.",
            "items": {
              "$ref": "#/components/schemas/InvoiceRefundDetails"
            },
            "title": "Invoice Refund Details",
            "type": "array"
          },
          "mark_invoices_as_unpaid": {
            "default": true,
            "description": "Indica si las Invoices quedan marcadas como no pagadas tras la devolución. Se envía en `false` al devolver un pago duplicado, para que la deuda no vuelva a quedar pendiente.",
            "title": "Mark Invoices As Unpaid",
            "type": "boolean"
          },
          "reason": {
            "description": "Motivo de la devolución.",
            "title": "Reason",
            "type": "string"
          },
          "refund_amount": {
            "description": "Monto a devolver. Si se omite, se devuelve el monto total de la Transaction; cuando viene `invoice_refund_details`, se devuelve la suma de los montos indicados ahí.",
            "title": "Refund Amount",
            "type": "number"
          },
          "void_invoices": {
            "default": false,
            "description": "Indica si las Invoices asociadas a la Transaction quedan anuladas tras la devolución.",
            "title": "Void Invoices",
            "type": "boolean"
          }
        },
        "required": [
          "id_transaction",
          "reason"
        ],
        "title": "RefundTransactionPublicInterface",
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
    "/refund/transaction": {
      "post": {
        "description": "Devuelve el dinero de un pago, total o parcialmente.\n\nSe usa para reversar un pago ya cobrado. Toku registra la devolución como una Transaction propia de tipo `REVERSED`, ligada al pago original, y la aplica sobre las Invoices que ese pago había saldado.\n\nSi se omite `refund_amount`, se devuelve el monto total del pago. Para devolver solo una parte, indica el monto; y si el pago saldó varias Invoices, usa `invoice_refund_details` para precisar cuánto corresponde a cada una.\n\nLa operación no es idempotente: cada llamada crea una devolución nueva y las parciales se acumulan sobre el mismo pago, así que reenviar la misma petición vuelve a devolver el monto mientras quede saldo; cuando ya no queda, la petición es rechazada con estado 400.\n\nCuando la devolución se envía al gateway en línea, la respuesta ya trae el desenlace y el comprobante. En los productos que se devuelven por lote o de forma asíncrona, `success` llega en `false` con `error` en `null`: la devolución quedó iniciada y el gateway la confirma después.",
        "operationId": "refund_transaction_public",
        "parameters": [
          {
            "description": "Llave de API de una Account, para operar sobre esa Account en lugar de la principal.",
            "in": "header",
            "name": "x-account-key",
            "required": false,
            "schema": {
              "default": "",
              "title": "X-Account-Key",
              "type": "string"
            }
          }
        ],
        "requestBody": {
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/RefundTransactionPublicInterface"
              }
            }
          },
          "required": true
        },
        "responses": {
          "200": {
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/PublicRefundResponse"
                }
              }
            },
            "description": "Successful Response"
          },
          "400": {
            "description": "La Transaction no admite la devolución: su gateway no admite devoluciones, no es reembolsable, el monto no es válido —por ejemplo, excede lo que queda por devolver— o la devolución parcial requiere anular las deudas asociadas."
          },
          "403": {
            "description": "La Transaction pertenece a otra organización, o su gateway no tiene habilitadas las devoluciones para tu organización."
          },
          "404": {
            "description": "La Transaction indicada no existe."
          },
          "422": {
            "description": "El cuerpo de la petición no pasó la validación."
          }
        },
        "summary": "Crear Refund de Transaction",
        "tags": [
          "Refunds"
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
      "description": "Devoluciones de dinero sobre un pago ya realizado. Toku registra cada devolución como una Transaction propia de tipo `REVERSED`, ligada al pago original, y la aplica sobre las Invoices que ese pago había saldado.",
      "name": "Refunds"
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