import amqp from "amqplib";

const EVENT_EXCHANGE = "dcicflix.events";

export interface InteractionCreatedEvent {
  eventId: string;
  type: "interaction.created";
  version: 1;
  occurredAt: string;
  payload: {
    userId: string;
    movieId: string;
    rating: number;
    comment: string;
    createdAt: string;
  };
}

export async function publishInteractionCreated(event: InteractionCreatedEvent): Promise<void> {
  const rabbitmqUrl = process.env.RABBITMQ_URL;
  if (!rabbitmqUrl) {
    throw new Error("RABBITMQ_URL must be configured");
  }

  const connection = await amqp.connect(rabbitmqUrl);
  try {
    const channel = await connection.createConfirmChannel();
    await channel.assertExchange(EVENT_EXCHANGE, "topic", { durable: true });

    let returned = false;
    const onReturn = (message: amqp.Message) => {
      if (message.properties.messageId === event.eventId) {
        returned = true;
      }
    };
    channel.on("return", onReturn);

    try {
      await new Promise<void>((resolve, reject) => {
        channel.publish(
          EVENT_EXCHANGE,
          event.type,
          Buffer.from(JSON.stringify(event)),
          {
            contentType: "application/json",
            deliveryMode: 2,
            messageId: event.eventId,
            type: event.type,
            timestamp: Math.floor(Date.parse(event.occurredAt) / 1000),
            mandatory: true
          },
          (error) => {
            if (error) {
              reject(error);
            } else {
              resolve();
            }
          }
        );
      });

      if (returned) {
        throw new Error(`RabbitMQ could not route interaction event ${event.eventId}`);
      }
    } finally {
      channel.removeListener("return", onReturn);
    }
  } finally {
    await connection.close();
  }
}
