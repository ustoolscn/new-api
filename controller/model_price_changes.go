package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func ApplyModelPrices(c *gin.Context) {
	var request struct {
		Items     []model.ModelPriceChange `json:"items"`
		FillEmpty bool                     `json:"fillEmpty"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, err)
		return
	}
	count, err := model.ApplyModelPrices(request.Items, request.FillEmpty)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, count)
}
