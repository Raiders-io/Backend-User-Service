# Variables
COMPOSE_FILE = ./docker-compose.yml
COMPOSE      = docker compose -f $(COMPOSE_FILE)
NETWORK      = api-network
IMAGE        = user-api:local

# Colors for status lines (bold cyan / reset)
INFO  = \033[1;36m
RESET = \033[0m

all: run

build: env
	@printf '$(INFO)==> Building images$(RESET)\n'
	@$(COMPOSE) build

network:
	@printf '$(INFO)==> Ensuring network $(NETWORK)$(RESET)\n'
	@docker network create --internal $(NETWORK) 2>/dev/null || true

env:
	@printf '$(INFO)==> Generating .env and starting stack (start.sh)$(RESET)\n'
	@./start.sh -i

run: network env
	@printf '$(INFO)==> Starting services$(RESET)\n'
	@$(COMPOSE) up -d

down:
	@printf '$(INFO)==> Stopping containers and removing network$(RESET)\n'
	@$(COMPOSE) down --remove-orphans
	@docker network rm $(NETWORK) 2>/dev/null || true

down-v:
	@printf '$(INFO)==> Stopping containers, removing volumes and network$(RESET)\n'
	@$(COMPOSE) down -v --remove-orphans
	@docker network rm $(NETWORK) 2>/dev/null || true

clean: down
	@printf '$(INFO)==> Removing image $(IMAGE)$(RESET)\n'
	@docker rmi $(IMAGE) 2>/dev/null || true

clean-all: down-v
	@printf '$(INFO)==> Removing image $(IMAGE)$(RESET)\n'
	@docker rmi $(IMAGE) 2>/dev/null || true

clean-i:
	@printf '$(INFO)==> Removing image $(IMAGE)$(RESET)\n'
	@docker rmi $(IMAGE) 2>/dev/null || true

list:
	@printf '$(INFO)==> Project images$(RESET)\n'
	@$(COMPOSE) images
	@printf '$(INFO)==> Project containers$(RESET)\n'
	@$(COMPOSE) ps -a

.PHONY: build network env run all down down-v clean clean-all clean-i list
